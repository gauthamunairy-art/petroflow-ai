"""Archive security tests (spec Section 5 — zip-slip & path traversal prevention)."""

from __future__ import annotations

import io
import stat
import zipfile

import pytest

from app.services.archive_security import (
    ArchiveSecurityError,
    safe_extract_zip,
)


def _make_zip(entries: dict[str, bytes], symlink: bool = False) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name, data in entries.items():
            info = zipfile.ZipInfo(name)
            if symlink:
                info.external_attr = (stat.S_IFLNK | 0o777) << 16
            zf.writestr(info, data)
    return buf.getvalue()


def test_safe_extract_happy_path(tmp_path):
    dest = tmp_path / "out"
    zip_bytes = _make_zip({"a/DATA": b"RUNSPEC\n", "b/INC": b"WELLSPEC\n"})
    zip_path = tmp_path / "input.zip"
    zip_path.write_bytes(zip_bytes)

    extracted = safe_extract_zip(zip_path, dest)
    names = {p.name for p in extracted}
    assert names == {"DATA", "INC"}
    assert (dest / "a" / "DATA").read_text() == "RUNSPEC\n"


def test_zip_slip_rejected(tmp_path):
    """.. traversal entry must be rejected, nothing extracted."""
    dest = tmp_path / "out"
    zip_bytes = _make_zip({"../escape.txt": b"pwned", "good/DATA": b"x"})
    zip_path = tmp_path / "input.zip"
    zip_path.write_bytes(zip_bytes)

    with pytest.raises(ArchiveSecurityError, match="parent-traversal|escapes"):
        safe_extract_zip(zip_path, dest)
    # Nothing should have been extracted (validation happens before extraction).
    assert not list(dest.rglob("*"))


def test_absolute_path_rejected(tmp_path):
    dest = tmp_path / "out"
    zip_bytes = _make_zip({"/etc/passwd": b"x", "good/DATA": b"x"})
    zip_path = tmp_path / "input.zip"
    zip_path.write_bytes(zip_bytes)

    with pytest.raises(ArchiveSecurityError, match="absolute path"):
        safe_extract_zip(zip_path, dest)


def test_symlink_rejected(tmp_path):
    dest = tmp_path / "out"
    zip_bytes = _make_zip({"evil.lnk": b"x"}, symlink=True)
    zip_path = tmp_path / "input.zip"
    zip_path.write_bytes(zip_bytes)

    with pytest.raises(ArchiveSecurityError, match="symlink"):
        safe_extract_zip(zip_path, dest)


def test_size_bomb_rejected(tmp_path):
    """Declared uncompressed size bomb must be rejected without writing 3GB."""
    dest = tmp_path / "out"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("big.DATA", b"x")
        zf.filelist[0].file_size = 3_000_000_000  # declare 3GB after writestr
    zip_path = tmp_path / "input.zip"
    zip_path.write_bytes(buf.getvalue())

    with pytest.raises(ArchiveSecurityError, match="bomb|size"):
        safe_extract_zip(zip_path, dest)
    assert not list(dest.rglob("*"))


def test_too_many_entries_rejected(tmp_path):
    dest = tmp_path / "out"
    entries = {f"f{i}.DATA": b"x" for i in range(20000)}
    zip_bytes = _make_zip(entries)
    zip_path = tmp_path / "input.zip"
    zip_path.write_bytes(zip_bytes)

    with pytest.raises(ArchiveSecurityError, match="too many entries"):
        safe_extract_zip(zip_path, dest)


def test_resolved_path_stays_inside_sandbox(tmp_path):
    dest = tmp_path / "out"
    # A nested normal entry should resolve inside dest.
    zip_bytes = _make_zip({"deck/sub/well.INC": b"WELLSPEC\n"})
    zip_path = tmp_path / "input.zip"
    zip_path.write_bytes(zip_bytes)

    extracted = safe_extract_zip(zip_path, dest)
    assert all(str(p).startswith(str(dest.resolve())) for p in extracted)
