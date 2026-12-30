"""Multi-layer upload file validation: extension allowlist, double-extension check,
MIME screening, magic-byte inspection, and safe ZIP/shapefile archive verification.
"""
from __future__ import annotations

import os
from pathlib import Path, PurePosixPath
import re
import stat
import zipfile

from app.api.exception.exceptions import JsonError

# Explicitly permitted single-file extensions (lowercased, with leading dot).
ALLOWED_SINGLE_EXTS: frozenset[str] = frozenset({
    # Geospatial raster
    ".tif", ".tiff",
    # Geospatial vector
    ".zip", ".geojson", ".json", ".gpkg", ".kml", ".kmz",
    # Tabular
    ".csv", ".tsv", ".xlsx", ".xls", ".ods",
    # Documents & media
    ".pdf", ".doc", ".docx", ".odt", ".rtf",
    ".ppt", ".pptx", ".odp",
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp",
    ".txt", ".md", ".xml",
})

# Allowed component extensions when uploading a multi-file shapefile folder.
SHP_REQUIRED_EXTS: frozenset[str] = frozenset({".cpg", ".dbf", ".shp", ".prj", ".shx"})
SHP_ZIP_REQUIRED_EXTS: frozenset[str] = frozenset({".dbf", ".shp", ".prj", ".shx"})
SHP_COMPANION_EXTS: frozenset[str] = SHP_REQUIRED_EXTS | frozenset({
    ".sbn", ".sbx", ".qpj", ".xml", ".fix", ".aih", ".ain", ".atx", ".mxs",
})

# Dangerous executable / script / active-web extensions rejected anywhere (including inside zips & double extensions).
BLOCKED_EXTS: frozenset[str] = frozenset({
    ".exe", ".dll", ".so", ".dylib", ".com", ".msi", ".msp", ".scr", ".pif", ".sys", ".drv",
    ".sh", ".bash", ".zsh", ".csh", ".ksh", ".bat", ".cmd", ".ps1", ".psm1", ".vbs", ".vbe",
    ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".jse", ".wsf", ".wsh", ".hta",
    ".php", ".php3", ".php4", ".php5", ".phtml", ".phar",
    ".py", ".pyc", ".pyo", ".pyd", ".rb", ".pl", ".cgi", ".asp", ".aspx", ".jsp", ".jspx",
    ".html", ".htm", ".xhtml", ".shtml", ".svg", ".svgz", ".swf",
    ".jar", ".war", ".ear", ".class", ".elf", ".bin", ".apk", ".ipa", ".deb", ".rpm",
    ".reg", ".lnk", ".url", ".scf", ".iso", ".img", ".dmg", ".app", ".run",
})

# Dangerous MIME types rejected when explicitly declared by the client.
BLOCKED_MIME_PREFIXES: tuple[str, ...] = (
    "application/x-msdownload",
    "application/x-msdos-program",
    "application/x-executable",
    "application/x-sharedlib",
    "application/x-elf",
    "application/x-dosexec",
    "application/x-sh",
    "application/x-shellscript",
    "application/x-csh",
    "application/x-bat",
    "application/x-httpd-php",
    "text/x-php",
    "text/x-python",
    "text/x-shellscript",
    "text/html",
    "application/xhtml+xml",
    "image/svg+xml",
    "application/javascript",
    "text/javascript",
    "application/java-archive",
)

# Executable / dangerous magic byte prefixes that must never appear in data/document uploads.
DANGEROUS_MAGIC: tuple[tuple[bytes, str], ...] = (
    (b"MZ", "Windows executable (PE/MZ)"),
    (b"\x7fELF", "Linux executable (ELF)"),
    (b"\xca\xfe\xba\xbe", "Mach-O / Java class binary"),
    (b"\xfe\xed\xfa\xce", "Mach-O 32-bit binary"),
    (b"\xfe\xed\xfa\xcf", "Mach-O 64-bit binary"),
    (b"\xcf\xfa\xed\xfe", "Mach-O 64-bit binary"),
    (b"\xce\xfa\xed\xfe", "Mach-O 32-bit binary"),
    (b"#!/", "Shell/script shebang"),
    (b"#! /", "Shell/script shebang"),
)

# Magic byte signatures expected per extension.
TIFF_MAGICS = (b"II*\x00", b"MM\x00*", b"II+\x00", b"MM\x00+")
ZIP_MAGICS = (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")
OLE2_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
SQLITE_MAGIC = b"SQLite format 3\x00"
JPEG_MAGIC = b"\xff\xd8\xff"
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
GIF_MAGICS = (b"GIF87a", b"GIF89a")
SHP_MAGIC = b"\x00\x00\x27\x0a"

# Archive safety bounds (Zip bomb defense).
ZIP_MAX_ENTRIES = 500
ZIP_MAX_UNCOMPRESSED_BYTES = 2 * 1024 ** 3  # 2 GB
ZIP_MAX_RATIO = 100.0
ZIP_MIN_RATIO_CHECK_BYTES = 10 * 1024 * 1024  # apply ratio check once uncompressed > 10 MB

_CTRL_RE = re.compile(r"[\x00-\x1f\x7f]")
_TEXT_SCRIPT_RE = re.compile(rb"^\s*(?:<\?php\b|<!doctype\s+html\b|<html\b|<script\b)", re.IGNORECASE)
_XML_XXE_RE = re.compile(rb"<!(?:ENTITY|DOCTYPE)\b", re.IGNORECASE)
_WIN_DRIVE_RE = re.compile(r"^[a-zA-Z]:")


def shp_base_stem(filename: str) -> tuple[str, str]:
    """Return (base_stem, ext) handling double-extension '.shp.xml'."""
    name = Path(filename).name
    lower = name.lower()
    if lower.endswith(".shp.xml"):
        return name[:-8], ".xml"
    p = Path(name)
    return p.stem, p.suffix.lower()


def _check_double_extension(filename: str) -> None:
    """Reject disguised double extensions such as 'report.php.pdf' or 'tool.exe.tif'."""
    lower = filename.lower()
    if lower.endswith(".shp.xml"):
        parts = filename[:-8].split(".")
    else:
        parts = filename.split(".")
    if len(parts) <= 2:
        return
    # Inspect all intermediate extensions (between first stem segment and final ext).
    for seg in parts[1:-1]:
        candidate = f".{seg.lower()}"
        if candidate in BLOCKED_EXTS:
            raise JsonError(
                400,
                detail=f"Blocked filename '{filename}': suspicious double extension '{candidate}' is not allowed.",
            )


def validate_filename_and_ext(
    raw_filename: str,
    *,
    is_shapefile_part: bool = False,
    declared_mime: str | None = None,
) -> tuple[str, str]:
    """Validate filename characters, extension allowlist, double extensions, and declared MIME type.

    Returns (clean_basename, normalized_ext).
    """
    if not raw_filename or not str(raw_filename).strip():
        raise JsonError(400, detail="Missing filename")
    name = Path(str(raw_filename).replace("\\", "/")).name.strip()
    if not name or name in (".", "..") or _CTRL_RE.search(name):
        raise JsonError(400, detail="Invalid filename")
    if len(name) > 255:
        raise JsonError(400, detail="Filename is too long (max 255 characters)")

    _, ext = shp_base_stem(name)
    if not ext:
        raise JsonError(400, detail=f"File '{name}' must have a supported file extension.")
    if ext in BLOCKED_EXTS:
        raise JsonError(400, detail=f"File type '{ext}' is blocked for security reasons.")
    _check_double_extension(name)

    if is_shapefile_part:
        if ext not in SHP_COMPANION_EXTS:
            raise JsonError(
                400,
                detail=(
                    f"Unsupported shapefile component '{name}' ({ext}). "
                    "Upload a single shapefile folder containing .cpg, .dbf, .shp, .prj, and .shx."
                ),
            )
    else:
        if ext in (SHP_REQUIRED_EXTS | {".sbn", ".sbx"}):
            raise JsonError(
                400,
                detail=(
                    "Shapefile must be uploaded as a .zip, or upload a single folder "
                    "containing .cpg, .dbf, .shp, .prj, and .shx together."
                ),
            )
        if ext not in ALLOWED_SINGLE_EXTS:
            allowed_list = ", ".join(sorted(ALLOWED_SINGLE_EXTS))
            raise JsonError(
                400,
                detail=f"Unsupported file type '{ext}'. Allowed formats: {allowed_list}",
            )

    if declared_mime:
        mime = declared_mime.split(";", 1)[0].strip().lower()
        if any(mime.startswith(prefix) for prefix in BLOCKED_MIME_PREFIXES):
            raise JsonError(
                400,
                detail=f"Blocked content type '{mime}' for file '{name}'.",
            )

    return name, ext


def validate_magic_bytes(header: bytes, ext: str, filename: str = "upload") -> None:
    """Verify the leading bytes match the claimed extension and are not executable/script content."""
    if not header:
        raise JsonError(400, detail=f"File '{filename}' is empty.")

    ext = ext.lower()

    # Always block executable binaries disguised under any extension.
    for sig, label in DANGEROUS_MAGIC:
        if header.startswith(sig):
            raise JsonError(
                400,
                detail=f"File '{filename}' rejected: detected {label}, which is not permitted.",
            )

    if ext in (".tif", ".tiff"):
        if not header.startswith(TIFF_MAGICS):
            raise JsonError(
                400,
                detail=f"File '{filename}' is not a valid GeoTIFF/TIFF image (header signature mismatch).",
            )
        return

    if ext == ".pdf":
        # Allow minor leading whitespace/BOM before %PDF- per PDF spec tolerances.
        if b"%PDF-" not in header[:1024]:
            raise JsonError(
                400,
                detail=f"File '{filename}' is not a valid PDF document (missing %PDF- signature).",
            )
        return

    if ext == ".png":
        if not header.startswith(PNG_MAGIC):
            raise JsonError(400, detail=f"File '{filename}' is not a valid PNG image.")
        return

    if ext in (".jpg", ".jpeg"):
        if not header.startswith(JPEG_MAGIC):
            raise JsonError(400, detail=f"File '{filename}' is not a valid JPEG image.")
        return

    if ext == ".gif":
        if not header.startswith(GIF_MAGICS):
            raise JsonError(400, detail=f"File '{filename}' is not a valid GIF image.")
        return

    if ext == ".webp":
        if not (len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WEBP"):
            raise JsonError(400, detail=f"File '{filename}' is not a valid WebP image.")
        return

    if ext == ".bmp":
        if not header.startswith(b"BM"):
            raise JsonError(400, detail=f"File '{filename}' is not a valid BMP image.")
        return

    if ext == ".gpkg":
        if not header.startswith(SQLITE_MAGIC):
            raise JsonError(
                400,
                detail=f"File '{filename}' is not a valid GeoPackage (missing SQLite header).",
            )
        return

    if ext in (".zip", ".kmz", ".docx", ".xlsx", ".pptx", ".odt", ".odp", ".ods"):
        if not header.startswith(ZIP_MAGICS):
            raise JsonError(
                400,
                detail=f"File '{filename}' does not have a valid {ext} archive header.",
            )
        return

    if ext in (".doc", ".xls", ".ppt"):
        if not (header.startswith(OLE2_MAGIC) or header.startswith(ZIP_MAGICS)):
            raise JsonError(
                400,
                detail=f"File '{filename}' is not a valid Office document ({ext}).",
            )
        return

    if ext in (".shp", ".shx"):
        if not header.startswith(SHP_MAGIC):
            raise JsonError(
                400,
                detail=f"File '{filename}' is not a valid ESRI {ext} file (bad file code).",
            )
        return

    if ext in (".geojson", ".json"):
        stripped = header.lstrip(b"\xef\xbb\xbf \t\r\n")
        if not stripped or stripped[:1] not in (b"{", b"["):
            raise JsonError(
                400,
                detail=f"File '{filename}' is not valid JSON/GeoJSON (must start with '{{' or '[').",
            )
        return

    if ext in (".kml", ".xml"):
        stripped = header.lstrip(b"\xef\xbb\xbf \t\r\n")
        if _TEXT_SCRIPT_RE.match(stripped):
            raise JsonError(400, detail=f"File '{filename}' contains disallowed script/HTML markup.")
        if _XML_XXE_RE.search(header):
            raise JsonError(400, detail=f"File '{filename}' contains disallowed XML DTD/ENTITY declaration.")
        if not stripped.startswith(b"<"):
            raise JsonError(400, detail=f"File '{filename}' is not valid XML/KML content.")
        return

    if ext in (".csv", ".tsv", ".txt", ".md", ".rtf"):
        if _TEXT_SCRIPT_RE.match(header.lstrip(b"\xef\xbb\xbf")):
            raise JsonError(400, detail=f"File '{filename}' contains disallowed script/HTML content.")
        # Reject clearly binary payloads (skip check for UTF-16 BOM text).
        if not header.startswith((b"\xff\xfe", b"\xfe\xff")) and b"\x00" in header[:2048]:
            raise JsonError(
                400,
                detail=f"File '{filename}' appears to contain binary data, not {ext} text.",
            )
        if ext == ".rtf" and not header.lstrip().startswith(b"{\\rtf"):
            raise JsonError(400, detail=f"File '{filename}' is not a valid RTF document.")
        return


def validate_file_magic(path: Path, ext: str, filename: str | None = None) -> None:
    """Read the header of an on-disk file and verify its magic signature."""
    with path.open("rb") as fh:
        header = fh.read(4096)
    validate_magic_bytes(header, ext, filename or path.name)


def validate_zip_archive(
    zip_path: Path,
    *,
    require_shapefile: bool = False,
    filename: str = "archive.zip",
) -> None:
    """Validate archive integrity, block Zip-Slip traversal, symlinks, executables, and zip bombs."""
    try:
        with zipfile.ZipFile(zip_path) as zf:
            infos = zf.infolist()
            if len(infos) > ZIP_MAX_ENTRIES:
                raise JsonError(
                    400,
                    detail=f"Archive '{filename}' has too many entries ({len(infos)} > {ZIP_MAX_ENTRIES}).",
                )

            total_uncompressed = 0
            total_compressed = 0
            file_exts: set[str] = set()

            for info in infos:
                # Check symlinks via Unix file mode in external_attr.
                unix_mode = (info.external_attr >> 16) & 0o170000
                if unix_mode == stat.S_IFLNK:
                    raise JsonError(400, detail=f"Archive '{filename}' contains a disallowed symbolic link.")

                # Reject Zip-Slip path traversal, Windows drive paths, and null bytes.
                if "\x00" in info.filename:
                    raise JsonError(400, detail=f"Archive '{filename}' contains an invalid null-byte filename.")
                norm_name = info.filename.replace("\\", "/")
                posix = PurePosixPath(norm_name)
                if posix.is_absolute() or _WIN_DRIVE_RE.match(norm_name) or ".." in posix.parts:
                    raise JsonError(
                        400,
                        detail=f"Archive '{filename}' contains an unsafe path entry ('{info.filename}').",
                    )

                if info.is_dir() or norm_name.endswith("/"):
                    continue

                if info.flag_bits & 0x1:
                    raise JsonError(400, detail=f"Encrypted archive '{filename}' is not supported.")

                total_uncompressed += max(0, info.file_size)
                total_compressed += max(0, info.compress_size)
                if total_uncompressed > ZIP_MAX_UNCOMPRESSED_BYTES:
                    raise JsonError(
                        400,
                        detail=f"Archive '{filename}' expands beyond the 2 GB safety limit.",
                    )

                inner_name = posix.name
                _, inner_ext = shp_base_stem(inner_name)
                if inner_ext in BLOCKED_EXTS:
                    raise JsonError(
                        400,
                        detail=f"Archive '{filename}' contains a blocked file type ('{inner_name}').",
                    )
                _check_double_extension(inner_name)
                if inner_ext:
                    file_exts.add(inner_ext)

                # Inspect first 64 bytes of each entry to catch disguised executables/scripts inside zips.
                if info.file_size > 0:
                    with zf.open(info, "r") as member:
                        head = member.read(64)
                    for sig, label in DANGEROUS_MAGIC:
                        if head.startswith(sig):
                            raise JsonError(
                                400,
                                detail=f"Archive '{filename}' rejected: entry '{inner_name}' is a {label}.",
                            )
                    if inner_ext in (".shp", ".shx") and not head.startswith(SHP_MAGIC):
                        raise JsonError(
                            400,
                            detail=f"Archive '{filename}' rejected: '{inner_name}' is not a valid ESRI {inner_ext} file.",
                        )

            if total_uncompressed > ZIP_MIN_RATIO_CHECK_BYTES:
                ratio = total_uncompressed / max(1, total_compressed)
                if ratio > ZIP_MAX_RATIO:
                    raise JsonError(
                        400,
                        detail=f"Archive '{filename}' rejected: suspicious compression ratio ({ratio:.0f}:1).",
                    )

            if require_shapefile:
                missing_zip = SHP_ZIP_REQUIRED_EXTS - file_exts
                if missing_zip:
                    raise JsonError(
                        400,
                        detail=f"Shapefile .zip is missing required file(s): {', '.join(sorted(missing_zip))}",
                    )
    except zipfile.BadZipFile:
        raise JsonError(400, detail=f"Invalid .zip file '{filename}'.")
    except zipfile.LargeZipFile:
        raise JsonError(400, detail=f"Archive '{filename}' is corrupt or exceeds ZIP limits.")


def validate_ooxml_or_kmz(path: Path, ext: str, filename: str) -> None:
    """Light ZIP safety check for OOXML (.docx/.xlsx/.pptx), ODF, and .kmz containers."""
    validate_zip_archive(path, require_shapefile=False, filename=filename)


def validate_complete_file(path: Path, ext: str, filename: str, *, require_shapefile_zip: bool = True) -> None:
    """Full on-disk validation after a file has been received (magic bytes + archive safety)."""
    if not path.exists() or path.stat().st_size == 0:
        raise JsonError(400, detail=f"File '{filename}' is empty.")
    validate_file_magic(path, ext, filename)
    if ext == ".zip":
        validate_zip_archive(path, require_shapefile=require_shapefile_zip, filename=filename)
    elif ext in (".kmz", ".docx", ".xlsx", ".pptx", ".odt", ".odp", ".ods"):
        validate_ooxml_or_kmz(path, ext, filename)


def allowed_extensions_list() -> list[str]:
    return sorted(ALLOWED_SINGLE_EXTS)


def is_safe_path_within(root: Path, candidate: Path) -> bool:
    """Verify candidate resolves inside root (prevents path traversal / symlink escapes)."""
    try:
        return candidate.resolve().is_relative_to(root.resolve())
    except (OSError, ValueError):
        return False
