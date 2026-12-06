"""Non-destructive ECLIPSE / OPM .DATA Deck Templater (Phase 2.3).

Never rewrites or drops user keywords: copies the original study deck bundle verbatim,
injects clean ECLIPSE `MULTIPLY` (PORO/PERMX/PERMZ/MULTFLT) overrides into the GRID/EDIT
section or appends schedule overrides, and records exact SHA-256 provenance.
"""

from __future__ import annotations

import hashlib
import re
import shutil
from pathlib import Path
from typing import Any


def generate_deck_variant(
    src_dir: Path,
    deck_rel_path: str,
    dest_dir: Path,
    *,
    permx_mult: float = 1.0,
    poro_mult: float = 1.0,
    multflt: dict[str, float] | None = None,
    extra_schedule_inc: str | None = None,
) -> dict[str, Any]:
    """Copy a deck directory untouched and inject parameterized ECLIPSE overrides cleanly."""
    if dest_dir.exists():
        shutil.rmtree(dest_dir)
    shutil.copytree(src_dir, dest_dir)

    deck_path = dest_dir / deck_rel_path
    if not deck_path.exists():
        raise FileNotFoundError(f"Base deck not found: {deck_path}")

    text = deck_path.read_text(encoding="utf-8", errors="replace")
    grid_patch_lines: list[str] = []
    if abs(permx_mult - 1.0) > 1e-4 or abs(poro_mult - 1.0) > 1e-4:
        grid_patch_lines.append("\n-- PetroFlow Parameterized Override (MULTIPLY)")
        grid_patch_lines.append("MULTIPLY")
        if abs(permx_mult - 1.0) > 1e-4:
            grid_patch_lines.append(f"  'PERMX' {permx_mult:.4f} /")
            grid_patch_lines.append(f"  'PERMY' {permx_mult:.4f} /")
            grid_patch_lines.append(f"  'PERMZ' {permx_mult:.4f} /")
        if abs(poro_mult - 1.0) > 1e-4:
            grid_patch_lines.append(f"  'PORO'  {poro_mult:.4f} /")
        grid_patch_lines.append("/\n")

    if multflt:
        grid_patch_lines.append("\n-- PetroFlow Fault Transmissibility Override")
        grid_patch_lines.append("MULTFLT")
        for fname, mult in multflt.items():
            grid_patch_lines.append(f"  '{fname}' {mult:.4f} /")
        grid_patch_lines.append("/\n")

    if grid_patch_lines:
        patch_block = "\n".join(grid_patch_lines)
        # Inject right before PROPS section (end of GRID/EDIT)
        m_props = re.search(r"(?im)^\s*PROPS\b", text)
        if m_props:
            text = text[: m_props.start()] + patch_block + "\n" + text[m_props.start() :]
        else:
            text = text + "\n" + patch_block

    if extra_schedule_inc:
        text = text.rstrip() + "\n\n-- PetroFlow Schedule Patch\n" + extra_schedule_inc.strip() + "\n"

    deck_path.write_text(text, encoding="utf-8")
    digest = hashlib.sha256(deck_path.read_bytes()).hexdigest()

    return {
        "variant_dir": str(dest_dir),
        "deck_path": str(deck_path),
        "deck_sha256": digest,
        "overrides": {
            "permx_mult": permx_mult,
            "poro_mult": poro_mult,
            "multflt": multflt or {},
            "has_schedule_patch": bool(extra_schedule_inc),
        },
    }
