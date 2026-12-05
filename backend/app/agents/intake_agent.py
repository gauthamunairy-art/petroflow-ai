from __future__ import annotations

import hashlib
import re
from pathlib import Path

from app.config import settings
from app.models import AuditReport, DeckKeyword, StudyState, StudyStatus, UnitSystem
from app.services.archive_security import ArchiveSecurityError, safe_extract_zip

DECK_EXTS = {".DATA", ".data", ".INC", ".inc", ".GRDECL", ".grdecl", ".CSV", ".csv"}
BLOCKED_DECK_FEATURES = {"PYACTION", "PYINPUT", "PYOUTPUT", "MESSAGEFILE"}

UNIT_PATTERNS = {
    UnitSystem.METRIC: [r"\bMETRIC\b", r"\bSM3\b", r"\bBARA\b"],
    UnitSystem.FIELD: [r"\bFIELD\b", r"\bSTB\b", r"\bPSIA\b", r"\bFT\b"],
    UnitSystem.LAB: [r"\bLAB\b", r"\bCC\b", r"\bCP\b"],
}


class IntakeAgent:
    def __init__(self, gateway=None) -> None:
        self.gateway = gateway

    async def audit(self, state: StudyState) -> StudyState:
        upload_path = Path(state.upload_path)
        if not upload_path.exists():
            state.error = f"upload path not found: {upload_path.name}"
            state.advance(StudyStatus.FAILED)
            return state

        study_dir = Path(settings.STUDY_ROOT) / state.study_id
        study_dir.mkdir(parents=True, exist_ok=True)

        try:
            if upload_path.suffix.lower() == ".zip":
                root = study_dir / "extracted"
                files = safe_extract_zip(upload_path, root)
            elif upload_path.is_dir():
                root = upload_path
                files = [p for p in upload_path.rglob("*") if p.is_file()]
            else:
                root = upload_path.parent
                files = [upload_path]
        except ArchiveSecurityError as exc:
            state.error = f"archive rejected: {exc}"
            state.advance(StudyStatus.FAILED)
            return state
        except Exception as exc:
            state.error = f"upload unpack failed: {exc}"
            state.advance(StudyStatus.FAILED)
            return state

        deck_files = [p for p in files if p.suffix.upper() in {".DATA", ".INC", ".GRDECL", ".CSV"}]
        main_deck = self._find_main_deck(deck_files)

        warnings: list[str] = []
        missing_files: list[str] = []

        if main_deck is None:
            warnings.append("no .DATA main deck found")
        else:
            missing_files = self._walk_includes(main_deck, root)
            warnings.extend(self._validate_keywords(deck_files))
            warnings.extend(self._reject_unsafe_deck_features(deck_files))

        deck_sha = self._combined_hash(deck_files)
        report = AuditReport(
            study_id=state.study_id,
            is_complete=bool(main_deck) and not missing_files and not warnings,
            unit_system=self._detect_units(deck_files),
            missing_files=[Path(item).name for item in missing_files],
            found_files=[p.name for p in deck_files],
            warnings=warnings,
            extracted_constraints={},
            economics_defaults_used={},
            deck_sha256=deck_sha,
        )

        state.audit_report = report
        state.missing_files = report.missing_files

        if missing_files:
            state.advance(StudyStatus.AWAITING_GAPS)
            return state

        if warnings:
            state.error = "Deck QC blocked the study: " + "; ".join(warnings[:8])
            state.advance(StudyStatus.BLOCKED)
            return state

        if main_deck is not None:
            state.upload_path = str(main_deck)

        state.advance(StudyStatus.AUDIT)
        return state

    @staticmethod
    def _find_main_deck(files: list[Path]) -> Path | None:
        data_files = sorted(p for p in files if p.suffix.upper() == ".DATA")
        return data_files[0] if data_files else None

    @staticmethod
    def _strip_comment(line: str) -> str:
        return line.split("--", 1)[0]

    @classmethod
    def _include_targets(cls, text: str) -> list[str]:
        cleaned = "\n".join(cls._strip_comment(line) for line in text.splitlines())
        targets: list[str] = []
        pattern = re.compile(r"\bINCLUDE\b\s*(?:\n|\s)+(['\"])(.*?)\1\s*/?", re.IGNORECASE)
        for match in pattern.finditer(cleaned):
            targets.append(match.group(2).strip())
        return targets

    @classmethod
    def _walk_includes(cls, main_deck: Path, root: Path) -> list[str]:
        missing: list[str] = []
        seen: set[Path] = set()
        root = root.resolve()

        def _is_symlink_in_path(path: Path) -> bool:
            """True if any component of ``path`` (relative to root) is a symlink."""
            try:
                rel = path.relative_to(root)
            except ValueError:
                return True
            cur = root
            for part in rel.parts:
                cur = cur / part
                if cur.is_symlink():
                    return True
            return False

        def resolve_safe(base: Path, name: str) -> Path | None:
            raw = Path(name)
            if raw.is_absolute():
                missing.append(name)
                return None

            candidates = [(base / raw), (root / raw)]
            for candidate in candidates:
                # Reject symlinks anywhere in the path — they can escape the sandbox.
                if candidate.is_symlink():
                    missing.append(name)
                    return None
                resolved = candidate.resolve()
                if root not in resolved.parents and resolved != root:
                    missing.append(name)
                    return None
                if resolved.exists():
                    return resolved
            missing.append(name)
            return None

        def visit(deck: Path) -> None:
            deck = deck.resolve()
            if deck in seen or not deck.exists():
                return
            seen.add(deck)
            try:
                text = deck.read_text(errors="ignore")
            except OSError:
                return
            for target in cls._include_targets(text):
                resolved = resolve_safe(deck.parent, target)
                if resolved:
                    visit(resolved)

        visit(main_deck)
        return sorted(set(missing))

    @staticmethod
    def _detect_units(files: list[Path]) -> UnitSystem:
        hits: dict[UnitSystem, int] = {u: 0 for u in UnitSystem if u is not UnitSystem.UNKNOWN}
        for file in files:
            if file.suffix.upper() not in {".DATA", ".INC"}:
                continue
            try:
                text = file.read_text(errors="ignore").upper()
            except OSError:
                continue
            for system, patterns in UNIT_PATTERNS.items():
                if any(re.search(pattern, text, re.IGNORECASE) for pattern in patterns):
                    hits[system] += 1
        return max(hits, key=hits.get) if any(hits.values()) else UnitSystem.UNKNOWN

    @staticmethod
    def _validate_keywords(files: list[Path]) -> list[str]:
        present: set[str] = set()
        for file in files:
            if file.suffix.upper() not in {".DATA", ".INC"}:
                continue
            try:
                text = file.read_text(errors="ignore").upper()
            except OSError:
                continue
            for keyword in DeckKeyword.required():
                if re.search(rf"^\s*{keyword.value}\s*$", text, re.MULTILINE):
                    present.add(keyword.value)
        missing = [keyword.value for keyword in DeckKeyword.required() if keyword.value not in present]
        return [f"missing required deck sections: {', '.join(missing)}"] if missing else []

    @staticmethod
    def _reject_unsafe_deck_features(files: list[Path]) -> list[str]:
        warnings: list[str] = []
        for file in files:
            if file.suffix.upper() not in {".DATA", ".INC"}:
                continue
            try:
                text = file.read_text(errors="ignore").upper()
            except OSError:
                continue
            found = sorted(feature for feature in BLOCKED_DECK_FEATURES if re.search(rf"\b{feature}\b", text))
            if found:
                warnings.append(f"{file.name}: blocked unsafe deck feature(s): {', '.join(found)}")
        return warnings

    @staticmethod
    def _combined_hash(files: list[Path]) -> str:
        digest = hashlib.sha256()
        for file in sorted(files):
            try:
                digest.update(file.name.encode("utf-8"))
                digest.update(file.read_bytes())
            except OSError:
                continue
        return digest.hexdigest()