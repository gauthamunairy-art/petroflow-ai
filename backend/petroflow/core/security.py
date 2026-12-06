"""Security utilities: password hashing, signed session tokens, path confinement,
zip-slip / zip-bomb extraction, and sliding-window rate limiting.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
import zipfile
from collections import deque
from pathlib import Path
from typing import Any

from petroflow.core.config import settings
from petroflow.core.provenance import PetroFlowError

SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
ALLOWED_UPLOAD_EXTS = {
    ".data",
    ".inc",
    ".grdecl",
    ".zip",
    ".xlsx",
    ".xls",
    ".csv",
    ".tsv",
    ".las",
    ".json",
    ".pdf",
    ".txt",
}


# ---------------------------------------------------------------------------
# Password hashing (scrypt — stdlib, memory-hard, no native deps)
# ---------------------------------------------------------------------------
def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
    return f"scrypt$16384$8$1${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, n_s, r_s, p_s, salt_hex, dk_hex = stored.split("$")
        if scheme != "scrypt":
            return False
        dk = hashlib.scrypt(
            password.encode("utf-8"),
            salt=bytes.fromhex(salt_hex),
            n=int(n_s),
            r=int(r_s),
            p=int(p_s),
            dklen=32,
        )
        return hmac.compare_digest(dk.hex(), dk_hex)
    except Exception:
        return False


# ---------------------------------------------------------------------------
# Signed session tokens (HMAC-SHA256, stateless + exp)
# ---------------------------------------------------------------------------
def create_session_token(user_id: str, email: str, role: str = "engineer") -> str:
    payload = {
        "uid": user_id,
        "email": email,
        "role": role,
        "exp": int(time.time()) + settings.SESSION_TTL_MINUTES * 60,
        "jti": secrets.token_hex(8),
    }
    body = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    sig = hmac.new(settings.session_secret, body, hashlib.sha256).hexdigest()
    return f"{body.hex()}.{sig}"


def verify_session_token(token: str) -> dict[str, Any] | None:
    try:
        body_hex, sig = token.split(".", 1)
        body = bytes.fromhex(body_hex)
        expected = hmac.new(settings.session_secret, body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return None
        data = json.loads(body.decode("utf-8"))
        if int(data.get("exp", 0)) < int(time.time()):
            return None
        return data
    except Exception:
        return None


# ---------------------------------------------------------------------------
# Path confinement & safe filenames
# ---------------------------------------------------------------------------
def sanitize_filename(name: str) -> str:
    base = Path(name.replace("\\", "/")).name
    cleaned = SAFE_FILENAME_RE.sub("_", base).strip("._")
    if not cleaned:
        cleaned = f"upload_{secrets.token_hex(4)}"
    return cleaned[:180]


def validate_upload_extension(filename: str) -> str:
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_UPLOAD_EXTS:
        raise PetroFlowError(
            f"Unsupported file type '{ext or 'none'}'. Allowed: {', '.join(sorted(ALLOWED_UPLOAD_EXTS))}"
        )
    return ext


def confine_path(root: Path, relative: str | Path) -> Path:
    """Resolve ``relative`` strictly inside ``root``; reject traversal, absolute paths, and symlinks."""
    root_resolved = root.resolve()
    rel_str = str(relative).replace("\\", "/")
    if rel_str.startswith("/") or re.match(r"^[A-Za-z]:", rel_str):
        raise PetroFlowError(f"Absolute path rejected: {relative}")
    parts = [p for p in rel_str.split("/") if p not in ("", ".")]
    if any(p == ".." for p in parts):
        raise PetroFlowError(f"Path traversal rejected: {relative}")

    candidate = root_resolved
    for part in parts:
        candidate = candidate / part
        if candidate.is_symlink():
            raise PetroFlowError(f"Symlink rejected: {relative}")

    resolved = candidate.resolve()
    try:
        resolved.relative_to(root_resolved)
    except ValueError as exc:
        raise PetroFlowError(f"Path escapes sandbox root: {relative}") from exc
    return resolved


# ---------------------------------------------------------------------------
# Safe ZIP extraction (zip-slip, symlinks, zip-bomb ratio & total size)
# ---------------------------------------------------------------------------
def safe_extract_zip(zip_path: Path, dest_dir: Path) -> list[Path]:
    dest_dir.mkdir(parents=True, exist_ok=True)
    extracted: list[Path] = []
    total_bytes = 0

    with zipfile.ZipFile(zip_path, "r") as zf:
        infos = zf.infolist()
        if len(infos) > settings.MAX_ARCHIVE_MEMBERS:
            raise PetroFlowError(
                f"Archive has {len(infos)} entries, exceeding limit of {settings.MAX_ARCHIVE_MEMBERS}"
            )

        for info in infos:
            # Reject Unix symlinks (mode 0o120000)
            unix_mode = (info.external_attr >> 16) & 0o170000
            if unix_mode == 0o120000:
                raise PetroFlowError(f"Symlink entry rejected in archive: {info.filename}")

            if info.is_dir():
                target = confine_path(dest_dir, info.filename)
                target.mkdir(parents=True, exist_ok=True)
                continue

            if info.compress_size > 0:
                ratio = info.file_size / info.compress_size
                if ratio > settings.MAX_ARCHIVE_RATIO and info.file_size > 10 * 1024 * 1024:
                    raise PetroFlowError(
                        f"Suspicious compression ratio ({ratio:.1f}x) for {info.filename}"
                    )

            total_bytes += info.file_size
            if total_bytes > settings.MAX_EXTRACTED_BYTES:
                raise PetroFlowError(
                    f"Extracted archive size exceeds {settings.MAX_EXTRACTED_BYTES} bytes"
                )

            target = confine_path(dest_dir, info.filename)
            target.parent.mkdir(parents=True, exist_ok=True)
            written = 0
            with zf.open(info, "r") as src, target.open("wb") as dst:
                while True:
                    chunk = src.read(65536)
                    if not chunk:
                        break
                    written += len(chunk)
                    if written > info.file_size + 65536 and written > 10 * 1024 * 1024:
                        raise PetroFlowError(f"Decompressed size mismatch for {info.filename}")
                    dst.write(chunk)
            extracted.append(target)

    return extracted


# ---------------------------------------------------------------------------
# Thread-safe sliding-window rate limiter (exact trailing window)
# ---------------------------------------------------------------------------
class SlidingWindowRateLimiter:
    def __init__(self, max_requests: int, window_seconds: float = 60.0):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = {}

    def allow(self, key: str, now: float | None = None) -> tuple[bool, int, float]:
        """Returns (allowed, remaining, retry_after_seconds)."""
        t = time.monotonic() if now is None else now
        cutoff = t - self.window_seconds
        with self._lock:
            q = self._buckets.setdefault(key, deque())
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= self.max_requests:
                retry_after = max(0.0, q[0] + self.window_seconds - t)
                return False, 0, retry_after
            q.append(t)
            return True, self.max_requests - len(q), 0.0

    def remaining(self, key: str, now: float | None = None) -> int:
        t = time.monotonic() if now is None else now
        cutoff = t - self.window_seconds
        with self._lock:
            q = self._buckets.get(key)
            if not q:
                return self.max_requests
            while q and q[0] <= cutoff:
                q.popleft()
            return max(0, self.max_requests - len(q))


def ensure_default_admin_password() -> str:
    if settings.ADMIN_PASSWORD:
        return settings.ADMIN_PASSWORD
    cred_file = settings.DATA_DIR / "admin_credentials.txt"
    if cred_file.exists():
        for line in cred_file.read_text(encoding="utf-8").splitlines():
            if line.startswith("password="):
                return line.split("=", 1)[1].strip()
    pw = secrets.token_urlsafe(16)
    cred_file.parent.mkdir(parents=True, exist_ok=True)
    cred_file.write_text(f"email={settings.ADMIN_EMAIL}\npassword={pw}\n", encoding="utf-8")
    try:
        os.chmod(cred_file, 0o600)
    except OSError:
        pass
    return pw
