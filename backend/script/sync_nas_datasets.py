"""Restore dataset metadata rows (and re-publish GIS layers to GeoServer) from files already on the NAS.

Useful after `docker compose down -v` wiped the PostgreSQL and GeoServer volumes while the
CIFS NAS still holds the uploaded folders:

    <NAS>/<Pillar>/<Criterion>/<Title>/<files>

Usage (inside the backend container):
    # 1. Preview what will be restored without modifying DB or GeoServer
    docker compose exec backend python script/sync_nas_datasets.py --dry-run

    # 2. Restore into DB and re-process / re-publish to GeoServer
    docker compose exec backend python script/sync_nas_datasets.py --owner-email admin@example.com

    # 3. Restore DB records only (skip GeoServer publishing / COG conversion)
    docker compose exec backend python script/sync_nas_datasets.py --no-process
"""
from __future__ import annotations

import argparse
import hashlib
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.api.service.datasets.dataset_service import (  # noqa: E402
    Dataset_service,
    FORMATS,
    KIND_FOLDER,
    SHP_COMPANION_EXTS,
    SHP_REQUIRED_EXTS,
    _safe_fs_name,
)
from app.api.service.datasets.processing import process_dataset  # noqa: E402
from app.api.service.holistic.geo_utils import MEDIA_DIR  # noqa: E402
from app.database.config.session import SessionLocal  # noqa: E402
from app.database.models import Dataset, User  # noqa: E402
from app.database.models.model_dataset import (  # noqa: E402
    CATEGORIES,
    KIND_FILE,
    KIND_VECTOR,
    STATUS_PROCESSING,
    STATUS_READY,
)

SKIP_TOP_DIRS = {"_incoming", "deleted", "#recycle", "@eadir"}
GENERATED_NAMES = {"description.txt", "data.gpkg", "data.csv"}
HASH_CHUNK = 4 * 1024 * 1024


def _build_pillar_map() -> dict[str, str]:
    mapping: dict[str, str] = {}
    for key, label in CATEGORIES.items():
        mapping[key.lower()] = key
        mapping[label.lower()] = key
        mapping[_safe_fs_name(label, key).lower()] = key
    return mapping


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(HASH_CHUNK):
            h.update(chunk)
    return h.hexdigest()


def _detect_dataset_in_folder(folder: Path) -> dict | None:
    """Identify the primary uploaded file(s) inside a dataset folder."""
    files = [
        p for p in sorted(folder.iterdir())
        if p.is_file() and not p.name.startswith(".") and ".tmp_" not in p.name
    ]
    if not files:
        return None

    desc_path = folder / "description.txt"
    description = desc_path.read_text(encoding="utf-8", errors="replace").strip() if desc_path.is_file() else None

    data_files = [p for p in files if p.name.lower() not in GENERATED_NAMES]
    if not data_files:
        # Fallback if only data.gpkg or data.csv exists
        data_files = [p for p in files if p.name.lower() != "description.txt"]
    if not data_files:
        return None

    # Detect multi-file shapefile folder
    shp_parts = [p for p in data_files if p.suffix.lower() in SHP_COMPANION_EXTS]
    present_exts = {p.suffix.lower() for p in shp_parts}
    if ".shp" in present_exts and SHP_REQUIRED_EXTS.issubset(present_exts):
        primary = next(p for p in shp_parts if p.suffix.lower() == ".shp")
        per_file_hashes = [(p.name.lower(), _sha256_file(p)) for p in shp_parts]
        combo = hashlib.sha256()
        for name_l, digest in sorted(per_file_hashes):
            combo.update(f"{name_l}:{digest};".encode("utf-8"))
        total_size = sum(p.stat().st_size for p in shp_parts)
        return {
            "primary_path": primary,
            "original_filename": primary.name,
            "source_format": "shapefile_dir",
            "kind": KIND_VECTOR,
            "file_hash": combo.hexdigest(),
            "size_bytes": total_size,
            "description": description or None,
        }

    # Single dataset file (prefer known geo/tabular format over stray docs if multiple exist)
    primary = next((p for p in data_files if p.suffix.lower() in FORMATS), data_files[0])
    ext = primary.suffix.lower()
    source_format, kind = FORMATS.get(ext, ((ext.lstrip(".") or "file")[:20], KIND_FILE))
    return {
        "primary_path": primary,
        "original_filename": primary.name,
        "source_format": source_format,
        "kind": kind,
        "file_hash": _sha256_file(primary),
        "size_bytes": primary.stat().st_size,
        "description": description or None,
    }


def _iter_dataset_folders(datasets_root: Path, pillar_map: dict[str, str]):
    """Yield (category, criterion, title, folder_path) for every dataset folder on the NAS."""
    if not datasets_root.exists():
        return
    for pillar_dir in sorted(datasets_root.iterdir()):
        if not pillar_dir.is_dir() or pillar_dir.name in SKIP_TOP_DIRS or pillar_dir.name.startswith("."):
            continue
        category = pillar_map.get(pillar_dir.name.lower())
        if category is None:
            print(f"[SKIP] Unknown top-level folder: {pillar_dir.name}")
            continue

        # Expected layout: <Pillar>/<Criterion>/<Title>/<files>
        for level1 in sorted(pillar_dir.iterdir()):
            if not level1.is_dir() or level1.name.startswith("."):
                continue
            level1_files = [p for p in level1.iterdir() if p.is_file() and not p.name.startswith(".")]
            level1_subdirs = [p for p in level1.iterdir() if p.is_dir() and not p.name.startswith(".")]

            # Handle legacy 2-level layout: <Pillar>/<Title>/<files>
            if level1_files and not level1_subdirs:
                yield category, None, level1.name, level1
                continue

            criterion_name = level1.name
            if criterion_name in KIND_FOLDER.values() and category != "other":
                criterion_value = None
            else:
                criterion_value = criterion_name

            for title_dir in sorted(level1_subdirs):
                yield category, criterion_value, title_dir.name, title_dir


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true", help="List detected NAS datasets without writing to DB")
    parser.add_argument("--no-process", action="store_true", help="Insert DB rows as ready without re-running GeoServer/COG processing")
    parser.add_argument("--skip-if-nas-disconnected", action="store_true", help="Exit 0 with a warning if NAS is not mounted")
    parser.add_argument("--owner-email", help="Assign restored datasets to this user email (default: first active superuser)")
    parser.add_argument("--uploader-name", default="Restored from NAS", help="Value stored in uploader_name")
    args = parser.parse_args()

    nas = Dataset_service.nas_status()
    if not nas["connected"]:
        msg = f"NAS not connected ({nas['message']}); skipping dataset restore."
        if args.skip_if_nas_disconnected:
            print(f"[SKIP] {msg}")
            return
        sys.exit(msg)

    datasets_root = MEDIA_DIR / "datasets"
    if not datasets_root.exists():
        sys.exit(f"Datasets folder not found: {datasets_root}")

    pillar_map = _build_pillar_map()
    db = SessionLocal()
    try:
        owner: User | None = None
        if args.owner_email:
            owner = db.query(User).filter(User.email == args.owner_email.strip().lower()).first()
            if owner is None:
                sys.exit(f"No user found with email: {args.owner_email}")
        else:
            owner = db.query(User).filter(User.role == "superuser", User.is_active.is_(True)).order_by(User.id).first()

        restored = 0
        skipped_dup = 0
        skipped_empty = 0
        failed_proc = 0
        to_process: list[int] = []

        for category, criterion, title, folder in _iter_dataset_folders(datasets_root, pillar_map):
            info = _detect_dataset_in_folder(folder)
            if info is None:
                skipped_empty += 1
                print(f"[EMPTY] {folder.relative_to(datasets_root)}")
                continue

            existing = db.query(Dataset).filter(Dataset.file_hash == info["file_hash"]).first()
            if existing is not None:
                skipped_dup += 1
                print(f"[EXISTS #{existing.id}] {category} / {criterion or '-'} / {title} ({info['original_filename']})")
                continue

            size_mb = info["size_bytes"] / (1024 * 1024)
            if args.dry_run:
                restored += 1
                print(f"[WOULD RESTORE] {category} / {criterion or '-'} / {title} -> {info['original_filename']} ({size_mb:.2f} MB, {info['source_format']})")
                continue

            ds = Dataset(
                uploaded_by=owner.id if owner else None,
                uploader_name=args.uploader_name[:255],
                title=title[:255],
                category=category,
                criterion=criterion[:255] if criterion else None,
                description=info["description"],
                kind=info["kind"],
                source_format=info["source_format"],
                original_filename=info["original_filename"][:255],
                file_hash=info["file_hash"],
                size_bytes=info["size_bytes"],
                source_path=str(info["primary_path"]),
                file_path=str(info["primary_path"]) if args.no_process else None,
                status=STATUS_READY if args.no_process else STATUS_PROCESSING,
                info={},
            )
            db.add(ds)
            db.commit()
            db.refresh(ds)
            restored += 1
            print(f"[RESTORED #{ds.id}] {category} / {criterion or '-'} / {title} ({size_mb:.2f} MB, {info['source_format']})")
            if not args.no_process:
                to_process.append(ds.id)

        if not args.dry_run and to_process:
            print(f"\nProcessing & publishing {len(to_process)} dataset(s) to GeoServer...")
            for ds_id in to_process:
                process_dataset(ds_id)
                db.expire_all()
                refreshed = db.get(Dataset, ds_id)
                if refreshed and refreshed.status == STATUS_READY:
                    print(f"  [READY #{ds_id}] {refreshed.title} (layer={refreshed.geoserver_layer or '-'})")
                else:
                    failed_proc += 1
                    err = refreshed.error if refreshed else "missing row"
                    print(f"  [FAILED #{ds_id}] {err}")

        print(
            f"\nSummary: restored={restored}, already_in_db={skipped_dup}, "
            f"empty={skipped_empty}, processing_failed={failed_proc}"
            + (" (dry-run)" if args.dry_run else "")
        )
    finally:
        db.close()


if __name__ == "__main__":
    main()
