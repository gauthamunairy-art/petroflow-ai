"""Non-Destructive ECLIPSE/OPM Include Overrides & Typed Pydantic Schedule Writer (Phases 1.3 & 2.1).

Rules enforced:
- Never regex-rewrite user keywords in place; write standalone `.inc` files and insert a single `INCLUDE` directive.
- All new wells, completions, and controls are validated via strict Pydantic models and serialized in
  exact ECLIPSE keyword column order (WELSPECS, COMPDAT, WCONPROD, WCONINJE).
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field


class NewWell(BaseModel):
    name: str = Field(min_length=1, max_length=16)
    group: str = Field(default="G1", max_length=16)
    i: int = Field(ge=1)  # 1-based ECLIPSE I index
    j: int = Field(ge=1)  # 1-based ECLIPSE J index
    ref_depth_m: float | None = Field(default=None, gt=0)
    phase: Literal["OIL", "WATER", "GAS"] = "OIL"


class Completion(BaseModel):
    well: str = Field(min_length=1, max_length=16)
    i: int = Field(ge=1)
    j: int = Field(ge=1)
    k1: int = Field(ge=1)
    k2: int = Field(ge=1)
    status: Literal["OPEN", "SHUT"] = "OPEN"
    wellbore_diam_m: float = Field(default=0.2159, gt=0.02, lt=1.0)
    skin: float = Field(default=0.0, ge=-7.0, le=50.0)


class ProducerControl(BaseModel):
    """Exact ECLIPSE WCONPROD 12-item order:
    1:Well 2:Status 3:Mode 4:ORAT 5:WRAT 6:GRAT 7:LRAT 8:RESV 9:BHP 10:THP 11:VFP 12:ALQ
    """

    well: str = Field(min_length=1, max_length=16)
    status: Literal["OPEN", "SHUT", "STOP"] = "OPEN"
    control_mode: Literal["ORAT", "WRAT", "GRAT", "LRAT", "RESV", "BHP", "THP"] = "BHP"
    orat: float | None = Field(default=None, ge=0.0)
    wrat: float | None = Field(default=None, ge=0.0)
    grat: float | None = Field(default=None, ge=0.0)
    lrat: float | None = Field(default=None, ge=0.0)
    resv: float | None = Field(default=None, ge=0.0)
    bhp: float = Field(gt=0.0)
    thp: float | None = Field(default=None, gt=0.0)
    vfp_table: int | None = Field(default=None, ge=0)
    alq: float | None = Field(default=None)


class InjectorControl(BaseModel):
    """Exact ECLIPSE WCONINJE order:
    1:Well 2:Fluid 3:Status 4:Mode 5:RATE 6:RESV 7:BHP
    """

    well: str = Field(min_length=1, max_length=16)
    fluid: Literal["WATER", "GAS", "OIL"] = "WATER"
    status: Literal["OPEN", "SHUT", "STOP"] = "OPEN"
    control_mode: Literal["RATE", "RESV", "BHP", "THP"] = "BHP"
    rate: float | None = Field(default=None, ge=0.0)
    resv: float | None = Field(default=None, ge=0.0)
    bhp: float = Field(gt=0.0)


class SchedulePatch(BaseModel):
    wells: list[NewWell] = Field(default_factory=list)
    completions: list[Completion] = Field(default_factory=list)
    producers: list[ProducerControl] = Field(default_factory=list)
    injectors: list[InjectorControl] = Field(default_factory=list)

    def to_eclipse_inc(self, header_comment: str = "PetroFlow Typed Schedule Include") -> str:
        def _fmt(v: float | int | None) -> str:
            return "1*" if v is None else (f"{v:.4g}" if isinstance(v, float) else str(v))

        lines = [
            "-- ======================================================================",
            f"-- {header_comment}",
            "-- Generated from strict Pydantic schedule contracts (exact ECLIPSE order)",
            "-- ======================================================================",
            "",
        ]
        if self.wells:
            lines.append("WELSPECS")
            for w in self.wells:
                lines.append(
                    f"  '{w.name}' '{w.group}' {w.i} {w.j} {_fmt(w.ref_depth_m)} '{w.phase}' /"
                )
            lines.extend(["/", ""])

        if self.completions:
            lines.append("COMPDAT")
            for c in self.completions:
                k_lo, k_hi = min(c.k1, c.k2), max(c.k1, c.k2)
                lines.append(
                    f"  '{c.well}' {c.i} {c.j} {k_lo} {k_hi} '{c.status}' 2* {c.wellbore_diam_m:.4f} 1* {c.skin:.3f} /"
                )
            lines.extend(["/", ""])

        if self.producers:
            lines.append("WCONPROD")
            for p in self.producers:
                # Strict 12-item WCONPROD order
                lines.append(
                    f"  '{p.well}' '{p.status}' '{p.control_mode}' "
                    f"{_fmt(p.orat)} {_fmt(p.wrat)} {_fmt(p.grat)} {_fmt(p.lrat)} {_fmt(p.resv)} "
                    f"{p.bhp:.2f} {_fmt(p.thp)} {_fmt(p.vfp_table)} {_fmt(p.alq)} /"
                )
            lines.extend(["/", ""])

        if self.injectors:
            lines.append("WCONINJE")
            for inj in self.injectors:
                lines.append(
                    f"  '{inj.well}' '{inj.fluid}' '{inj.status}' '{inj.control_mode}' "
                    f"{_fmt(inj.rate)} {_fmt(inj.resv)} {inj.bhp:.2f} /"
                )
            lines.extend(["/", ""])

        return "\n".join(lines)


def write_perm_poro_overrides(
    path: Path,
    *,
    permx_mult: float = 1.0,
    poro_mult: float = 1.0,
    permz_ratio: float | None = None,
    multflt: dict[str, float] | None = None,
) -> Path:
    """Write a non-destructive ECLIPSE GRID/EDIT include file for rock & fault multipliers."""
    lines: list[str] = ["-- PetroFlow Parameter Override Include (non-destructive)"]
    if abs(permx_mult - 1.0) > 1e-5 or abs(poro_mult - 1.0) > 1e-5 or permz_ratio is not None:
        lines.append("MULTIPLY")
        if abs(permx_mult - 1.0) > 1e-5:
            lines.append(f"  'PERMX' {permx_mult:.6g} /")
            lines.append(f"  'PERMY' {permx_mult:.6g} /")
        pz = (permx_mult * permz_ratio) if permz_ratio is not None else permx_mult
        if abs(pz - 1.0) > 1e-5:
            lines.append(f"  'PERMZ' {pz:.6g} /")
        if abs(poro_mult - 1.0) > 1e-5:
            lines.append(f"  'PORO'  {poro_mult:.6g} /")
        lines.append("/")
    if multflt:
        lines.append("")
        lines.append("MULTFLT")
        for fname, mult in multflt.items():
            lines.append(f"  '{fname}' {float(mult):.6g} /")
        lines.append("/")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def write_tuning_override(
    path: Path,
    *,
    tsinit_days: float = 0.25,
    tsmaxz_days: float = 30.0,
    tsminz_days: float = 1e-4,
    newtmx: int = 20,
    newtmn: int = 1,
    litmax: int = 50,
) -> Path:
    """Write a safe Run Doctor TUNING include file to stabilize Newton/timestep convergence."""
    lines = [
        "-- PetroFlow Run Doctor TUNING Override (non-destructive)",
        "TUNING",
        f"  {tsinit_days:.4g} {tsmaxz_days:.4g} {tsminz_days:.4g} /",
        "  /",
        f"  {newtmx} {newtmn} {litmax} /",
    ]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def insert_include_directive(
    deck_text: str,
    include_filename: str,
    *,
    section: Literal["GRID", "PROPS", "SCHEDULE"] = "GRID",
) -> str:
    """Insert a single `INCLUDE '<file>' /` directive at the end of a section without mutating existing keywords."""
    directive = f"\n-- PetroFlow Injected Include\nINCLUDE\n  '{include_filename}' /\n"
    if section == "GRID":
        m = re.search(r"(?im)^\s*(EDIT|PROPS)\b", deck_text)
        if m:
            return deck_text[: m.start()] + directive + "\n" + deck_text[m.start() :]
    elif section == "PROPS":
        m = re.search(r"(?im)^\s*(REGIONS|SOLUTION)\b", deck_text)
        if m:
            return deck_text[: m.start()] + directive + "\n" + deck_text[m.start() :]
    elif section == "SCHEDULE":
        m = re.search(r"(?im)^\s*END\b", deck_text)
        if m:
            return deck_text[: m.start()] + directive + "\n" + deck_text[m.start() :]
    return deck_text.rstrip() + "\n" + directive
