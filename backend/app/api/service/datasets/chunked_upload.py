"""Chunked, resumable dataset upload service.

Splits large files (up to 1 GB) into small chunks (default 8 MB) so uploads never hit
Cloudflare Tunnel's 100 MB single-request limit or stall behind proxy buffering.

Lifecycle:
  1. init_upload()    -> validates auth, NAS, metadata, extensions, MIME, size, and session quotas
  2. receive_chunk()  -> writes raw octet-stream chunk to local staging; validates magic bytes at offset 0
  3. complete_upload()-> verifies sizes, runs full archive/magic validation, checks SHA-256 duplicate,
                         moves assembled file(s) onto NAS folder hierarchy, inserts Dataset row, returns ds
  4. abort_upload()   -> removes staging directory immediately
"""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import shutil
import threading
import time
import uuid

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.exception.exceptions import JsonError
from app.api.service.audit_service import Audit_service
from app.api.service.datasets import upload_validator
from app.api.service.datasets.dataset_service import (
    Dataset_service,
    FORMATS,
    KIND_FOLDER,
    _datasets_dir,
    _safe_fs_name,
    _write_description_file,
)
from app.api.service.holistic import geo_utils
from app.conf.logging import logger
from app.conf.settings import Settings
from app.database.models import Dataset, User
from app.database.models.model_dataset import CATEGORIES, KIND_FILE, KIND_VECTOR, STATUS_PROCESSING

_UPLOAD_ID_RE = re.compile(r"^[0-9a-f]{32}$")
_META_FILE = "meta.json"
_session_lock = threading.Lock()


def _staging_root() -> Path:
    """Fast local temp folder for active upload chunks (avoids slow random SMB/CIFS writes per chunk)."""
    root = geo_utils.MEDIA_DIR / "temp" / "_upload_sessions"
    root.mkdir(parents=True, exist_ok=True)
    return root


def _cleanup_expired_sessions(ttl_seconds: int) -> None:
    """Best-effort removal of expired abandoned upload sessions."""
    root = _staging_root()
    now = time.time()
    try:
        for entry in root.iterdir():
            if not entry.is_dir():
                continue
            meta_path = entry / _META_FILE
            try:
                if meta_path.exists():
                    meta = json.loads(meta_path.read_text(encoding="utf-8"))
                    exp = float(meta.get("expires_at", 0))
                    grace = 1800 if meta.get("status") == "finalizing" else 0
                    if exp + grace < now:
                        shutil.rmtree(entry, ignore_errors=True)
                elif now - entry.stat().st_mtime > ttl_seconds:
                    shutil.rmtree(entry, ignore_errors=True)
            except (OSError, ValueError):
                if now - entry.stat().st_mtime > ttl_seconds:
                    shutil.rmtree(entry, ignore_errors=True)
    except OSError:
        pass


def _count_active_sessions(user_id: int) -> tuple[int, int]:
    """Return (user_count, global_count) of unexpired active upload sessions."""
    root = _staging_root()
    now = time.time()
    user_count = 0
    global_count = 0
    try:
        for entry in root.iterdir():
            if not entry.is_dir():
                continue
            meta_path = entry / _META_FILE
            if not meta_path.exists():
                continue
            try:
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
                if float(meta.get("expires_at", 0)) < now:
                    continue
                global_count += 1
                if int(meta.get("user_id", -1)) == user_id:
                    user_count += 1
            except (OSError, ValueError, TypeError):
                continue
    except OSError:
        pass
    return user_count, global_count


def _session_dir(upload_id: str) -> Path:
    if not _UPLOAD_ID_RE.match(upload_id or ""):
        raise JsonError(400, detail="Invalid upload session ID")
    root = _staging_root()
    d = root / upload_id
    if not upload_validator.is_safe_path_within(root, d):
        raise JsonError(400, detail="Invalid upload session ID")
    return d


def _load_owned_session(upload_id: str, user: User) -> tuple[Path, dict]:
    sdir = _session_dir(upload_id)
    meta_path = sdir / _META_FILE
    if not meta_path.exists():
        raise JsonError(404, detail="Upload session not found or expired")
    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise JsonError(404, detail="Upload session metadata is unreadable")

    if float(meta.get("expires_at", 0)) < time.time():
        shutil.rmtree(sdir, ignore_errors=True)
        raise JsonError(410, detail="Upload session expired. Please start the upload again.")

    if int(meta.get("user_id", -1)) != user.id:
        raise JsonError(403, detail="You do not own this upload session.")
    return sdir, meta


def _save_meta(sdir: Path, meta: dict) -> None:
    tmp = sdir / f"{_META_FILE}.tmp"
    tmp.write_text(json.dumps(meta), encoding="utf-8")
    tmp.replace(sdir / _META_FILE)


def _validate_metadata(
    category: str,
    criterion: str | None,
    title: str | None,
    uploader_name: str | None,
    description: str | None,
) -> tuple[str, str | None, str, str, str | None]:
    if category not in CATEGORIES:
        raise JsonError(400, detail=f"Unknown category '{category}'", categories=list(CATEGORIES))
    clean_criterion = (criterion or "").strip()[:255] or None
    if category == "other" and not clean_criterion:
        raise JsonError(400, detail="Enter what type of data this is for the Other category")
    clean_uploader = (uploader_name or "").strip()[:255]
    if not clean_uploader:
        raise JsonError(400, detail="Enter the name of the person uploading the data")
    clean_title = (title or "").strip()[:255]
    if not clean_title:
        raise JsonError(400, detail="Enter a title for the dataset")
    clean_description = (description or "").strip() or None
    return category, clean_criterion, clean_title, clean_uploader, clean_description


def init_upload(
    db: Session,
    user: User,
    *,
    category: str,
    criterion: str | None,
    title: str | None,
    description: str | None,
    uploader_name: str | None,
    join_field: str | None,
    files: list[dict],
    audit_meta: dict | None = None,
) -> dict:
    """Validate everything upfront and allocate a resumable upload session."""
    s = Settings()
    nas = Dataset_service.nas_status()
    if not nas["connected"]:
        raise JsonError(503, detail=f"Cannot upload: {nas['message']}")

    category, clean_criterion, clean_title, clean_uploader, clean_description = _validate_metadata(
        category, criterion, title, uploader_name, description
    )

    if not files:
        raise JsonError(400, detail="No files specified for upload")
    if len(files) > 20:
        raise JsonError(400, detail="Too many files in a single upload session (max 20)")

    max_bytes = s.MAX_UPLOAD_BYTES
    is_multi = len(files) > 1
    parsed_files: list[dict] = []
    total_size = 0

    for idx, f in enumerate(files):
        raw_name = str(f.get("filename") or "")
        size = int(f.get("size_bytes") or 0)
        mime = str(f.get("content_type") or "") or None
        clean_name, ext = upload_validator.validate_filename_and_ext(
            raw_name,
            is_shapefile_part=is_multi,
            declared_mime=mime,
        )
        if size < 0:
            raise JsonError(400, detail=f"Invalid file size for '{clean_name}'")
        if size == 0 and (not is_multi or ext in upload_validator.SHP_REQUIRED_EXTS):
            raise JsonError(400, detail=f"File '{clean_name}' is empty")
        total_size += size
        if total_size > max_bytes:
            raise JsonError(413, detail="Total upload size exceeds the 1 GB limit")
        stem, _ = upload_validator.shp_base_stem(clean_name)
        parsed_files.append({
            "index": idx,
            "filename": clean_name,
            "stem": stem,
            "ext": ext,
            "mime": mime,
            "size_bytes": size,
            "received_bytes": 0,
            "magic_checked": False,
        })

    if is_multi:
        present_exts = {p["ext"] for p in parsed_files}
        missing = upload_validator.SHP_REQUIRED_EXTS - present_exts
        if missing:
            raise JsonError(
                400,
                detail=(
                    f"Incomplete shapefile: missing {', '.join(sorted(missing))}. "
                    "Upload a .zip or include .cpg, .dbf, .shp, .prj, and .shx in one folder."
                ),
            )
        stems = {p["stem"].lower() for p in parsed_files if p["ext"] in upload_validator.SHP_REQUIRED_EXTS}
        if len(stems) != 1:
            raise JsonError(
                400,
                detail="Upload one shapefile at a time (all component files must have the same name).",
            )
        source_format, kind = "shapefile_dir", KIND_VECTOR
        primary_filename = next(p["filename"] for p in parsed_files if p["ext"] == ".shp")
    else:
        ext = parsed_files[0]["ext"]
        source_format, kind = FORMATS.get(ext, ((ext.lstrip(".") or "file")[:20], KIND_FILE))
        primary_filename = parsed_files[0]["filename"]

    with _session_lock:
        _cleanup_expired_sessions(s.UPLOAD_SESSION_TTL_SECONDS)
        user_active, global_active = _count_active_sessions(user.id)
        if user_active >= s.MAX_CONCURRENT_UPLOADS_PER_USER:
            raise JsonError(
                429,
                detail=(
                    f"You already have {user_active} active upload(s). "
                    "Wait for them to finish or cancel an existing upload."
                ),
                retry_after=10,
            )
        if global_active >= s.MAX_CONCURRENT_UPLOADS_GLOBAL:
            raise JsonError(
                429,
                detail="Server upload capacity is temporarily full. Please try again in a moment.",
                retry_after=15,
            )

        upload_id = uuid.uuid4().hex
        sdir = _staging_root() / upload_id
        sdir.mkdir(parents=True, exist_ok=False)
        now = time.time()
        meta = {
            "upload_id": upload_id,
            "status": "uploading",
            "user_id": user.id,
            "user_email": user.email,
            "client_ip": (audit_meta or {}).get("client_ip"),
            "category": category,
            "criterion": clean_criterion,
            "title": clean_title,
            "description": clean_description,
            "uploader_name": clean_uploader,
            "join_field": (join_field or "").strip() or None,
            "source_format": source_format,
            "kind": kind,
            "primary_filename": primary_filename,
            "total_size": total_size,
            "chunk_size": s.UPLOAD_CHUNK_BYTES,
            "files": parsed_files,
            "created_at": now,
            "expires_at": now + s.UPLOAD_SESSION_TTL_SECONDS,
        }
        _save_meta(sdir, meta)
        # Create empty placeholders for optional 0-byte shapefile companions so complete_upload succeeds.
        for pf in parsed_files:
            if pf["size_bytes"] == 0 and pf["ext"] not in upload_validator.SHP_REQUIRED_EXTS:
                (sdir / f"part_{pf['index']}{pf['ext']}").touch()
        # Create empty placeholders for optional 0-byte shapefile companions so complete_upload succeeds.
        for pf in parsed_files:
            if pf["size_bytes"] == 0 and pf["ext"] not in upload_validator.SHP_REQUIRED_EXTS:
                (sdir / f"part_{pf['index']}{pf['ext']}").touch()

    Audit_service.record(
        db,
        action="dataset_upload_init",
        user=user,
        target_type="upload_session",
        target_id=upload_id,
        detail={
            **(audit_meta or {}),
            "title": clean_title,
            "category": category,
            "file_count": len(parsed_files),
            "total_bytes": total_size,
            "primary_filename": primary_filename,
        },
    )

    return {
        "upload_id": upload_id,
        "chunk_size": s.UPLOAD_CHUNK_BYTES,
        "expires_in": s.UPLOAD_SESSION_TTL_SECONDS,
        "max_upload_bytes": max_bytes,
        "total_size": total_size,
        "accepted_extensions": upload_validator.allowed_extensions_list(),
    }


def get_upload_status(upload_id: str, user: User) -> dict:
    """Return byte progress per file so a dropped client connection can resume cleanly."""
    _, meta = _load_owned_session(upload_id, user)
    return {
        "upload_id": meta["upload_id"],
        "chunk_size": meta["chunk_size"],
        "total_size": meta["total_size"],
        "expires_at": datetime.fromtimestamp(meta["expires_at"], tz=timezone.utc).isoformat(),
        "files": [
            {
                "index": f["index"],
                "filename": f["filename"],
                "size_bytes": f["size_bytes"],
                "received_bytes": f["received_bytes"],
                "complete": f["received_bytes"] == f["size_bytes"],
            }
            for f in meta["files"]
        ],
    }


def receive_chunk(
    db: Session,
    upload_id: str,
    user: User,
    *,
    file_index: int,
    offset: int,
    chunk_bytes: bytes,
    chunk_sha256: str | None = None,
    audit_meta: dict | None = None,
) -> dict:
    """Append one contiguous chunk (or accept an idempotent retry) with immediate magic-byte check."""
    s = Settings()
    with _session_lock:
        sdir, meta = _load_owned_session(upload_id, user)
        if meta.get("status") == "finalizing":
            raise JsonError(409, detail="Upload is currently being finalized.")
        if file_index < 0 or file_index >= len(meta["files"]):
            raise JsonError(400, detail=f"Invalid file_index {file_index}")
        fmeta = meta["files"][file_index]
        expected_size = int(fmeta["size_bytes"])
        received = int(fmeta["received_bytes"])

        if offset < 0:
            raise JsonError(400, detail="Chunk offset cannot be negative")
        if len(chunk_bytes) > s.UPLOAD_CHUNK_BYTES + 1024 * 1024:
            raise JsonError(413, detail=f"Chunk exceeds {s.UPLOAD_CHUNK_BYTES // (1024 * 1024)} MB limit")
        if chunk_sha256:
            actual_sha = hashlib.sha256(chunk_bytes).hexdigest()
            if actual_sha.lower() != chunk_sha256.strip().lower():
                raise JsonError(400, detail="Chunk checksum mismatch — please retry this chunk")

        part_path = sdir / f"part_{file_index}{fmeta['ext']}"

        # Idempotent retry of an already-written chunk.
        if offset < received and offset + len(chunk_bytes) <= received:
            return {
                "upload_id": upload_id,
                "file_index": file_index,
                "received_bytes": received,
                "size_bytes": expected_size,
                "complete": received == expected_size,
                "duplicate_chunk": True,
            }

        if offset != received:
            raise JsonError(
                409,
                detail="Chunk offset mismatch; resume from received_bytes.",
                received_bytes=received,
            )

        if received + len(chunk_bytes) > expected_size:
            raise JsonError(400, detail="Chunk exceeds declared file size")

        # Validate magic bytes on the very first chunk so spoofed files fail fast (don't wait for 206 MB!).
        if offset == 0 and len(chunk_bytes) > 0:
            try:
                upload_validator.validate_magic_bytes(chunk_bytes[:4096], fmeta["ext"], fmeta["filename"])
            except JsonError as exc:
                shutil.rmtree(sdir, ignore_errors=True)
                Audit_service.record(
                    db,
                    action="dataset_upload_rejected",
                    user=user,
                    target_type="upload_session",
                    target_id=upload_id,
                    status="blocked",
                    detail={
                        **(audit_meta or {}),
                        "filename": fmeta["filename"],
                        "reason": exc.content.get("detail"),
                    },
                )
                raise
            fmeta["magic_checked"] = True

        # Write strictly at `offset` and truncate so a retry after a mid-write crash never leaves trailing bytes.
        if part_path.exists() and offset > 0:
            with part_path.open("r+b") as fh:
                fh.seek(offset)
                fh.write(chunk_bytes)
                fh.truncate(offset + len(chunk_bytes))
        else:
            with part_path.open("wb") as fh:
                fh.write(chunk_bytes)

        fmeta["received_bytes"] = received + len(chunk_bytes)
        meta["expires_at"] = time.time() + s.UPLOAD_SESSION_TTL_SECONDS
        _save_meta(sdir, meta)

        return {
            "upload_id": upload_id,
            "file_index": file_index,
            "received_bytes": fmeta["received_bytes"],
            "size_bytes": expected_size,
            "complete": fmeta["received_bytes"] == expected_size,
        }


def complete_upload(
    db: Session,
    upload_id: str,
    user: User,
    *,
    audit_meta: dict | None = None,
) -> Dataset:
    """Verify assembled files, compute SHA-256, check duplicates, move to NAS, and create Dataset row."""
    with _session_lock:
        sdir, meta = _load_owned_session(upload_id, user)
        if meta.get("status") == "finalizing":
            raise JsonError(409, detail="Upload is already being finalized.")
        meta["status"] = "finalizing"
        _save_meta(sdir, meta)

    should_cleanup = True
    try:
        nas = Dataset_service.nas_status()
        if not nas["connected"]:
            should_cleanup = False
            raise JsonError(503, detail=f"Cannot finalize upload: {nas['message']}")

        files_meta = meta["files"]
        staged_files: list[tuple[Path, str]] = []
        total_size = 0

        for fmeta in files_meta:
            part_path = sdir / f"part_{fmeta['index']}{fmeta['ext']}"
            expected_size = int(fmeta["size_bytes"])
            if not part_path.exists():
                raise JsonError(400, detail=f"Missing uploaded data for '{fmeta['filename']}'")
            actual_size = part_path.stat().st_size
            if actual_size != expected_size:
                raise JsonError(
                    400,
                    detail=f"Upload incomplete for '{fmeta['filename']}' ({actual_size}/{expected_size} bytes)",
                )
            total_size += actual_size

            # Full magic-byte + safe ZIP/OOXML/shapefile verification before touching the NAS.
            if actual_size > 0:
                upload_validator.validate_complete_file(
                    part_path,
                    fmeta["ext"],
                    fmeta["filename"],
                    require_shapefile_zip=(len(files_meta) == 1),
                )
            elif fmeta["ext"] in upload_validator.SHP_REQUIRED_EXTS:
                raise JsonError(400, detail=f"Shapefile component '{fmeta['filename']}' is empty")

            staged_files.append((part_path, fmeta["filename"]))

        # Compute exact same SHA-256 scheme as legacy single-shot upload so duplicates match across both paths.
        if len(files_meta) == 1:
            digest = hashlib.sha256()
            with staged_files[0][0].open("rb") as fh:
                while buf := fh.read(4 * 1024 * 1024):
                    digest.update(buf)
            file_hash = digest.hexdigest()
        else:
            per_file_hashes: list[tuple[str, str]] = []
            for part_path, fname in staged_files:
                f_digest = hashlib.sha256()
                with part_path.open("rb") as fh:
                    while buf := fh.read(4 * 1024 * 1024):
                        f_digest.update(buf)
                per_file_hashes.append((fname.lower(), f_digest.hexdigest()))
            combo = hashlib.sha256()
            for name_l, h in sorted(per_file_hashes):
                combo.update(f"{name_l}:{h};".encode("utf-8"))
            file_hash = combo.hexdigest()

        existing = db.query(Dataset).filter(Dataset.file_hash == file_hash).first()
        if existing is not None:
            raise JsonError(
                409,
                detail=(
                    f"Duplicate data: this file was already uploaded as \"{existing.title}\" "
                    f"in {CATEGORIES.get(existing.category, existing.category)}"
                    f"{' / ' + existing.criterion if existing.criterion else ''} "
                    f"on {existing.created_at:%d %b %Y}"
                    f"{' by ' + (existing.uploader_name or existing.uploader.email) if existing.uploader_name or existing.uploader else ''}."
                ),
                duplicate_of=existing.id,
            )

        category = meta["category"]
        kind = meta["kind"]
        primary_filename = meta["primary_filename"]
        clean_title = meta["title"]
        clean_description = meta["description"]
        join_field = meta.get("join_field")

        ds = Dataset(
            uploaded_by=user.id,
            uploader_name=meta["uploader_name"],
            title=clean_title,
            category=category,
            criterion=meta["criterion"],
            description=clean_description,
            kind=kind,
            source_format=meta["source_format"],
            original_filename=primary_filename[:255],
            file_hash=file_hash,
            size_bytes=total_size,
            source_path="",
            status=STATUS_PROCESSING,
            info={"join_field": join_field} if join_field else {},
        )
        db.add(ds)
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            raise JsonError(409, detail="Duplicate data: this file is being uploaded by someone else right now.")

        pillar_folder = _safe_fs_name(CATEGORIES.get(category, category), category)
        type_folder = _safe_fs_name(ds.criterion or KIND_FOLDER.get(kind, "Other"), "Other")
        folder_name = _safe_fs_name(ds.title, str(ds.id))
        workdir = _datasets_dir() / pillar_folder / type_folder / folder_name
        if workdir.exists():
            workdir = _datasets_dir() / pillar_folder / type_folder / f"{folder_name}_{ds.id}"
        workdir.mkdir(parents=True, exist_ok=True)

        primary_dest = None
        moved_dests: list[Path] = []
        try:
            for staged_path, orig_name in staged_files:
                orig_ext = Path(orig_name).suffix.lower()
                safe_name = _safe_fs_name(orig_name, f"file_{ds.id}{orig_ext if orig_ext and len(orig_ext) <= 10 else ''}")
                dest = workdir / safe_name
                tmp_dest = workdir / f".tmp_{upload_id}_{safe_name}"
                try:
                    shutil.copy2(str(staged_path), str(tmp_dest))
                    tmp_dest.replace(dest)
                except Exception:
                    tmp_dest.unlink(missing_ok=True)
                    raise
                moved_dests.append(dest)
                if orig_name == primary_filename:
                    primary_dest = dest
        except Exception:
            for d in moved_dests:
                d.unlink(missing_ok=True)
            db.rollback()
            raise

        _write_description_file(workdir, clean_description)
        ds.source_path = str(primary_dest or (workdir / primary_filename))
        db.commit()
        db.refresh(ds)

        Audit_service.record(
            db,
            action="dataset_upload",
            user=user,
            target_type="dataset",
            target_id=ds.id,
            detail={
                **(audit_meta or {}),
                "upload_mode": "chunked",
                "upload_id": upload_id,
                "title": ds.title,
                "category": ds.category,
                "kind": ds.kind,
                "size_bytes": ds.size_bytes,
                "sha256": file_hash,
            },
        )
        return ds
    finally:
        with _session_lock:
            if should_cleanup:
                shutil.rmtree(sdir, ignore_errors=True)
            elif (sdir / _META_FILE).exists():
                meta["status"] = "uploading"
                _save_meta(sdir, meta)


def abort_upload(upload_id: str, user: User) -> dict:
    """Cancel an active upload session and delete staged chunk files."""
    with _session_lock:
        sdir, meta = _load_owned_session(upload_id, user)
        if meta.get("status") == "finalizing":
            raise JsonError(409, detail="Cannot abort upload while it is finalizing.")
        shutil.rmtree(sdir, ignore_errors=True)
    logger.info("Aborted upload session %s by user %s", upload_id, user.id)
    return {"ok": True, "upload_id": upload_id}
