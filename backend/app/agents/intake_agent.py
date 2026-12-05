"""Data Intake & Audit Agent.

Unpacks uploads safely, walks .DATA INCLUDE references, validates
RUNSPEC/GRID/PROPS/SOLUTION/SCHEDULE keywords, detects unit systems
(METRIC vs FIELD vs LAB), and calls NVIDIA NIM multimodal model on
uploaded PDFs/images to extract constraints.

Outputs a structured ``AuditReport`` JSON.
"""

from __future__ import annotations

import hashlib
import re
from pathlib import Path

import structlog

from app.config import settings
from app.models import (
    AuditReport,
    DeckKeyword,
    StudyState,
    StudyStatus,
    UnitSystem,
)
from app.services.archive_security import ArchiveSecurityError, safe_extract_zip
from app.services.nim_gateway import NIMError, NimGateway

logger = structlog.get_logger(__name__)

DECK_EXTS = {".DATA", ".data", ".INC", ".inc", ".GRDECL", ".grdecl", ".CSV", ".csv"}

UNIT_PATTERNS = {
    UnitSystem.METRIC: [
        r"\bMETRIC\b", r"\bsm3\b", r"\bsm³\b", r"\bara\b", r"\bbarsa\b", r"\bmetre\b", r"\bm\b",
    ],
    UnitSystem.FIELD: [
        r"\bFIELD\b", r"\bstb\b", r"\bpsia\b", r"\bft\b", r"\bpsig\b",
    ],
    UnitSystem.LAB: [
        r"\bLAB\b", r"\bcc\b", r"\bpsi\b", r"\bcp\b", r"\b atm\b",
    ],
}

INCLUDE_RE = re.compile(r"^\s*INCLUDE\s+['\"]([^'\"]+)['\"]", re.IGNORECASE)


class IntakeAgent:
    def __init__(self, gateway: NimGateway | None = None) -> None:
        self.gateway = gateway

    # ------------------------------------------------------------------ entrypoint

    async def audit(self, state: StudyState) -> StudyState:
        upload_path = Path(state.upload_path)
        if not upload_path.exists():
            state.error = f"upload path not found: {upload_path}"
            state.advance(StudyStatus.FAILED)
            return state

        study_dir = Path(settings.STUDY_ROOT) / state.study_id
        study_dir.mkdir(parents=True, exist_ok=True)

        try:
            if upload_path.suffix.lower() == ".zip":
                files = safe_extract_zip(upload_path, study_dir / "extracted")
            elif upload_path.is_dir():
                files = [p for p in upload_path.rglob("*") if p.is_file()]
            else:
                files = [upload_path]
        except ArchiveSecurityError as exc:
            state.error = f"archive rejected: {exc}"
            state.advance(StudyStatus.FAILED)
            return state
        except Exception as exc:  # noqa: BLE001
            state.error = f"upload unpack failed: {exc}"
            state.advance(StudyStatus.FAILED)
            return state

        deck_files = [p for p in files if p.suffix.upper() in DECK_EXTS]
        pdf_files = [p for p in files if p.suffix.lower() == ".pdf"]
        image_files = [p for p in files if p.suffix.lower() in {".png", ".jpg", ".jpeg", ".tif", ".tiff"}]

        main_deck = self._find_main_deck(deck_files)
        missing = self._walk_includes(main_deck, study_dir / "extracted" if upload_path.suffix.lower() == ".zip" else upload_path)
        found = [str(p) for p in deck_files]

        # Compute combined SHA-256 of all deck files for reproducibility manifest.
        combined = b"".join(p.read_bytes() for p in sorted(deck_files))
        deck_sha = hashlib.sha256(combined).hexdigest()

        unit_system = self._detect_units(deck_files)
        warnings = self._validate_keywords(deck_files)

        extracted_constraints: dict = {}
        nim_traces: list[dict] = []
        if self.gateway is not None and (pdf_files or image_files):
            for pdf in pdf_files[:3]:
                try:
                    constraints, trace = await self._read_pdf_with_nim(pdf)
                    extracted_constraints.update(constraints)
                    nim_traces.append(trace)
                except NIMError as exc:
                    warnings.append(f"NIM PDF read failed for {pdf.name}: {exc}")
                    logger.warning("nim_pdf_read_failed", pdf=str(pdf), error=str(exc))

        report = AuditReport(
            study_id=state.study_id,
            is_complete=not missing,
            unit_system=unit_system,
            missing_files=missing,
            found_files=found,
            warnings=warnings,
            extracted_constraints=extracted_constraints,
            economics_defaults_used={
                "oil_price_usd_bbl": 75.0,
                "capex_usd_per_well": 5_000_000,
                "opex_usd_per_stb": 8.0,
                "discount_rate": 0.10,
            },
            deck_sha256=deck_sha,
        )

        state.audit_report = report
        state.missing_files = missing
        state.nim_traces.extend(nim_traces)

        if missing:
            state.advance(StudyStatus.AWAITING_GAPS)
        else:
            state.advance(StudyStatus.AUDIT)
        logger.info(
            "intake_audit_complete",
            study_id=state.study_id,
            complete=report.is_complete,
            unit_system=unit_system.value,
            missing=len(missing),
            decks=len(deck_files),
        )
        return state

    # ------------------------------------------------------------------ internals

    @staticmethod
    def _find_main_deck(files: list[Path]) -> Path | None:
        data_files = [p for p in files if p.suffix.upper() == ".DATA"]
        if data_files:
            return sorted(data_files)[0]
        inc_files = [p for p in files if p.suffix.upper() == ".INC"]
        return sorted(inc_files)[0] if inc_files else None

    @staticmethod
    def _walk_includes(main_deck: Path | None, root: Path) -> list[str]:
        """Recursively resolve INCLUDE references and report missing targets."""
        missing: list[str] = []
        seen: set[Path] = set()

        def visit(deck: Path | None) -> None:
            if deck is None or deck in seen or not deck.exists():
                return
            seen.add(deck)
            try:
                text = deck.read_text(errors="ignore")
            except OSError:
                return
            for line in text.splitlines():
                m = INCLUDE_RE.match(line)
                if not m:
                    continue
                target_name = m.group(1)
                # Resolve relative to the deck's directory, then the root.
                candidates = [deck.parent / target_name, root / target_name, Path(target_name)]
                resolved = next((c for c in candidates if c.exists()), None)
                if resolved is None:
                    missing.append(str(deck.parent / target_name))
                else:
                    visit(resolved)

        visit(main_deck)
        return sorted(set(missing))

    @staticmethod
    def _detect_units(files: list[Path]) -> UnitSystem:
        hits: dict[UnitSystem, int] = {u: 0 for u in UnitSystem if u is not UnitSystem.UNKNOWN}
        for f in files:
            if f.suffix.upper() not in {".DATA", ".INC"}:
                continue
            try:
                text = f.read_text(errors="ignore").upper()
            except OSError:
                continue
            for system, patterns in UNIT_PATTERNS.items():
                for pat in patterns:
                    if re.search(pat, text, re.IGNORECASE):
                        hits[system] += 1
                        break
        if not any(hits.values()):
            return UnitSystem.UNKNOWN
        return max(hits, key=hits.get)

    @staticmethod
    def _validate_keywords(files: list[Path]) -> list[str]:
        warnings: list[str] = []
        present: set[str] = set()
        for f in files:
            if f.suffix.upper() not in {".DATA", ".INC"}:
                continue
            try:
                text = f.read_text(errors="ignore").upper()
            except OSError:
                continue
            for kw in DeckKeyword:
                if re.search(rf"^\s*{kw.value}\s*$", text, re.MULTILINE):
                    present.add(kw.value)
        missing_kw = [kw.value for kw in DeckKeyword.required() if kw.value not in present]
        if missing_kw:
            warnings.append(f"missing RUNSPEC keywords/sections: {', '.join(missing_kw)}")
        return warnings

    async def _read_pdf_with_nim(self, pdf: Path) -> tuple[dict, dict]:
        """Feed PDF pages/images to Nemotron VLM to extract well/log constraints."""
        if self.gateway is None:
            raise NIMError("no gateway configured")
        try:
            import PyPDF2  # noqa: F401
        except ImportError as exc:
            raise NIMError("PyPDF2 not installed — cannot extract PDF text") from exc

        from PyPDF2 import PdfReader

        reader = PdfReader(str(pdf))
        page_texts: list[str] = []
        for page in reader.pages[:6]:
            page_texts.append(page.extract_text() or "")
        combined = "\n".join(page_texts)

        messages = [
            {
                "role": "user",
                "content": [
                    {
                        "type": "text",
                        "text": (
                            "You are a petroleum reservoir engineer. Read the uploaded well/geology "
                            "report pages and extract structured constraints relevant to reservoir "
                            "simulation: well names & coordinates, perforation intervals, "
                            "bottom-hole pressure limits, rates, rock/fluid properties, and any "
                            "economic assumptions. Return ONLY valid JSON with keys: "
                            "wells, bhp_limits, rates, rock_properties, fluid_properties, economics. "
                            "If a field is not mentioned, omit it or set null.\n\n"
                            + combined[:12000]
                        ),
                    }
                ],
            }
        ]

        completion = await self.gateway.complete_vision(messages, use_cache=True)
        try:
            import json as _json
            constraints = _json.loads(completion.content)
        except Exception:
            constraints = {"raw_text": completion.content[:2000]}

        trace = {
            "agent": "intake_agent",
            "prompt_hash": str(hash(combined)),
            "cached": completion.cached,
            "reasoning": completion.reasoning_content,
        }
        return constraints, trace
