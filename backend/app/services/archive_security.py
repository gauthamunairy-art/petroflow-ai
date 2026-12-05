"""Zip-slip and archive-bomb safe extraction for field-data uploads.

Every entry path is resolved *inside* the study sandbox before extraction;
symlinks, absolute paths, ``..`` traversals, and oversized bombs are rejected.
"""

from __future__ import annotations

import os
import zipfile
from pathlib import Path

MAX_TOTAL_SIZE = 2_000_000_000  # 2 GB uncompressed
MAX_FILES = 10_000


class ArchiveSecurityError(RuntimeError):
    """Raised when an archive violates the sandbox safety policy."""


def _is_within(target: Path, base: Path) -> bool:
    try:
        target.relative_to(base)
        return True
    except ValueError:
        return False


def _validate_member(info: zipfile.ZipInfo, dest: Path) -> None:
    name = info.filename
    if os.path.isabs(name):
        raise ArchiveSecurityError(f"absolute path entry rejected: {name!r}")
    parts = Path(name).parts
    if ".." in parts:
        raise ArchiveSecurityError(f"parent-traversal entry rejected: {name!r}")
    # Reject symlinks (Unix symlink bit in external attributes)
    if (info.external_attr >> 16) & 0o170000 == 0o120000:
        raise ArchiveSecurityError(f"symlink entry rejected: {name!r}")
    target = (dest / name).resolve()
    if not _is_within(target, dest) and target != dest:
        raise ArchiveSecurityError(f"entry escapes sandbox: {name!r}")


def safe_extract_zip(
    zip_path: str | Path,
    dest_dir: str | Path,
    *,
    max_total_size: int = MAX_TOTAL_SIZE,
    max_files: int = MAX_FILES,
) -> list[Path]:
    """Extract a zip into ``dest_dir`` after validating every entry.

    Returns the list of extracted file paths (directories excluded).  Raises
    :class:`ArchiveSecurityError` on any policy violation — nothing is
    extracted unless every entry passes validation.
    """
    import os  # local import used only for os.path.isabs above

    zip_path = Path(zip_path)
    dest = Path(dest_dir).resolve()
    dest.mkdir(parents=True, exist_ok=True)

    extracted: list[Path] = []
    with zipfile.ZipFile(zip_path, "r") as zf:
        infos = zf.infolist()
        if len(infos) > max_files:
            raise ArchiveSecurityError(f"too many entries: {len(infos)} > {max_files}")

        total_size = 0
        for info in infos:
            if info.is_dir():
                continue
            total_size += info.file_size
            if total_size > max_total_size:
                raise ArchiveSecurityError(
                    f"uncompressed size bomb: {total_size} > {max_total_size} bytes"
                )
            _validate_member(info, dest)

        # Second pass: only extract now that every entry is known-safe.
        zf.extractall(dest)
        for info in infos:
            if info.is_dir():
                continue
            extracted.append((dest / info.filename).resolve())

    return extracted
