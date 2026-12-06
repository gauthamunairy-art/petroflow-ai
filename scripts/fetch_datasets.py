"""Download real public oil & gas reservoir and well-log datasets for PetroFlow AI.

Datasets downloaded into `datasets/` (configurable via `--out`):
  - opm/spe1 : SPE1 black-oil benchmark (SPE1CASE1.DATA, SPE1CASE2.DATA)
  - opm/spe9 : SPE9 heterogeneous 3D benchmark (SPE9_CP.DATA, SPE9.DATA + INCLUDEs)
  - opm/norne: Norne North Sea field model (NORNE_ATW2013.DATA + all 57 INCLUDEs, ~28.5 MB)
  - volve    : Equinor Volve field production Excel (`Volve_production_data.xlsx`)
  - las      : Real North Sea Volve/Sleipner `.las` well logs

Uses only the Python standard library (`urllib.request`, `hashlib`, `json`).
Skips already-downloaded files unless `--force` is specified, and verifies
SHA-256 digests against `datasets/manifest.json` when available.
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sys
import urllib.request

OPM_BASE = "https://raw.githubusercontent.com/OPM/opm-data/master"
MLGEO_BASE = "https://raw.githubusercontent.com/yohanesnuwara/MLGeo/main"
PETRO_BASE = "https://raw.githubusercontent.com/andymcdgeo/Petrophysics-Python-Series/master"

OPM_LICENCE = "Open Database License (ODbL) / OPM opm-data public benchmark"
OPM_ATTR = "OPM Project (https://github.com/OPM/opm-data); SPE Comparative Solution Projects / Equinor Norne"
VOLVE_LICENCE = "Equinor Volve Data Village Open Data Licence"
VOLVE_ATTR = "Equinor ASA — Volve Field Data Village (mirrored on GitHub)"

NORNE_INCLUDES = [
    "INCLUDE/GRID/IRAP_1005.GRDECL",
    "INCLUDE/GRID/ACTNUM_0704.prop",
    "INCLUDE/FAULT/FAULT_JUN_05.INC",
    "INCLUDE/FAULT/FAULTMULT_AUG-2006.INC",
    "INCLUDE/PETRO/PORO_0704.prop",
    "INCLUDE/PETRO/NTG_0704.prop",
    "INCLUDE/PETRO/PERM_0704.prop",
    "INCLUDE/PETRO/MULTZ_HM_1.INC",
    "INCLUDE/PETRO/MULTZ_JUN_05_MOD.INC",
    "INCLUDE/PETRO/FLUXNUM_0704.prop",
    "INCLUDE/PETRO/MULTREGT_D_27.prop",
    "INCLUDE/PVT/PVT-WET-GAS.INC",
    "INCLUDE/PETRO/SWINITIAL.INC",
    "INCLUDE/RELPERM/SCAL_NORNE.INC",
    "INCLUDE/PETRO/FIPNUM_0704.prop",
    "INCLUDE/PETRO/EQLNUM_0704.prop",
    "INCLUDE/PETRO/E3.prop",
    "INCLUDE/SUMMARY/summary.data",
    "INCLUDE/SUMMARY/tracer.data",
    "INCLUDE/SUMMARY/gas.inc",
    "INCLUDE/SUMMARY/wpave.inc",
    "INCLUDE/VFP/DevNew.VFP",
    "INCLUDE/VFP/E1h.VFP",
    "INCLUDE/VFP/NEW_D2_GAS_0.00003.VFP",
    "INCLUDE/VFP/GAS_PD2.VFP",
    "INCLUDE/VFP/AlmostVertNew.VFP",
    "INCLUDE/VFP/GasProd.VFP",
    "INCLUDE/VFP/B1BH.Ecl",
    "INCLUDE/VFP/B2H.Ecl",
    "INCLUDE/VFP/B3H.Ecl",
    "INCLUDE/VFP/B4DH.Ecl",
    "INCLUDE/VFP/D1CH.Ecl",
    "INCLUDE/VFP/D2H.Ecl",
    "INCLUDE/VFP/D3BH.Ecl",
    "INCLUDE/VFP/E1H.Ecl",
    "INCLUDE/VFP/E3CH.Ecl",
    "INCLUDE/VFP/K3H.Ecl",
    "INCLUDE/VFP/pd2.VFP",
    "INCLUDE/VFP/pe2.VFP",
    "INCLUDE/VFP/PB1.PIPE.Ecl",
    "INCLUDE/VFP/PB2.PIPE.Ecl",
    "INCLUDE/VFP/PD1.PIPE.Ecl",
    "INCLUDE/VFP/PD2.PIPE.Ecl",
    "INCLUDE/VFP/PE1.PIPE.Ecl",
    "INCLUDE/VFP/PE2.PIPE.Ecl",
    "INCLUDE/VFP/WIC.PIPE.Ecl",
    "INCLUDE/VFP/WIF.PIPE.Ecl",
    "INCLUDE/VFP/C1H.Ecl",
    "INCLUDE/VFP/C2H.Ecl",
    "INCLUDE/VFP/C3H.Ecl",
    "INCLUDE/VFP/C4H.Ecl",
    "INCLUDE/VFP/C4AH.Ecl",
    "INCLUDE/VFP/F1H.Ecl",
    "INCLUDE/VFP/F2H.Ecl",
    "INCLUDE/VFP/F3H.Ecl",
    "INCLUDE/VFP/F4H.Ecl",
    "INCLUDE/BC0407_HIST01122006.SCH",
]


def build_catalog() -> dict[str, list[dict[str, str]]]:
    """Return dataset groups mapped to file specs."""
    spe1 = [
        {
            "rel_path": "opm/spe1/SPE1CASE1.DATA",
            "url": f"{OPM_BASE}/spe1/SPE1CASE1.DATA",
            "licence": OPM_LICENCE,
            "attribution": OPM_ATTR,
            "description": "SPE1 10x10x3 3-phase black-oil gas-injection benchmark (Case 1, Odeh 1981)",
        },
        {
            "rel_path": "opm/spe1/SPE1CASE2.DATA",
            "url": f"{OPM_BASE}/spe1/SPE1CASE2.DATA",
            "licence": OPM_LICENCE,
            "attribution": OPM_ATTR,
            "description": "SPE1 10x10x3 black-oil benchmark (Case 2, variable bubble-point)",
        },
    ]

    spe9 = [
        {
            "rel_path": "opm/spe9/SPE9_CP.DATA",
            "url": f"{OPM_BASE}/spe9/SPE9_CP.DATA",
            "licence": OPM_LICENCE,
            "attribution": OPM_ATTR,
            "description": "SPE9 24x25x15 corner-point heterogeneous dipping reservoir deck (Killough 1995)",
        },
        {
            "rel_path": "opm/spe9/SPE9.DATA",
            "url": f"{OPM_BASE}/spe9/SPE9.DATA",
            "licence": OPM_LICENCE,
            "attribution": OPM_ATTR,
            "description": "SPE9 24x25x15 Cartesian/TOPS heterogeneous reservoir deck (Killough 1995)",
        },
        {
            "rel_path": "opm/spe9/SPE9.GRDECL",
            "url": f"{OPM_BASE}/spe9/SPE9.GRDECL",
            "licence": OPM_LICENCE,
            "attribution": OPM_ATTR,
            "description": "SPE9 corner-point grid geometry INCLUDE (COORD/ZCORN) for SPE9_CP.DATA",
        },
        {
            "rel_path": "opm/spe9/PERMVALUES.DATA",
            "url": f"{OPM_BASE}/spe9/PERMVALUES.DATA",
            "licence": OPM_LICENCE,
            "attribution": OPM_ATTR,
            "description": "SPE9 log-normal 3D permeability field INCLUDE for SPE9_CP.DATA and SPE9.DATA",
        },
        {
            "rel_path": "opm/spe9/TOPSVALUES.DATA",
            "url": f"{OPM_BASE}/spe9/TOPSVALUES.DATA",
            "licence": OPM_LICENCE,
            "attribution": OPM_ATTR,
            "description": "SPE9 layer-1 structural tops INCLUDE for SPE9.DATA",
        },
    ]

    norne = [
        {
            "rel_path": "opm/norne/NORNE_ATW2013.DATA",
            "url": f"{OPM_BASE}/norne/NORNE_ATW2013.DATA",
            "licence": "Norne Benchmark Case Open Licence (NTNU / Equinor / OPM)",
            "attribution": "Equinor / NTNU / OPM Project (https://github.com/OPM/opm-data/tree/master/norne)",
            "description": "Norne 46x112x22 North Sea full-field ECLIPSE deck (ATW 2013)",
        }
    ]
    for inc in NORNE_INCLUDES:
        norne.append(
            {
                "rel_path": f"opm/norne/{inc}",
                "url": f"{OPM_BASE}/norne/{inc}",
                "licence": "Norne Benchmark Case Open Licence (NTNU / Equinor / OPM)",
                "attribution": "Equinor / NTNU / OPM Project (https://github.com/OPM/opm-data/tree/master/norne)",
                "description": f"Norne ATW2013 INCLUDE file ({inc})",
            }
        )

    volve = [
        {
            "rel_path": "volve/Volve_production_data.xlsx",
            "url": f"{MLGEO_BASE}/Volve%20production%20data.xlsx",
            "licence": VOLVE_LICENCE,
            "attribution": VOLVE_ATTR,
            "description": "Equinor Volve North Sea field daily and monthly well production history (2007-2016)",
        }
    ]

    las = [
        {
            "rel_path": "las/15_9-F-11A.las",
            "url": f"{MLGEO_BASE}/well_logs/15_9-F-11A.LAS",
            "licence": VOLVE_LICENCE,
            "attribution": VOLVE_ATTR,
            "description": "Volve field producer well 15/9-F-11 A composite wireline well log (LAS 2.0)",
        },
        {
            "rel_path": "las/15-9-19_SR_COMP.las",
            "url": f"{PETRO_BASE}/Data/15-9-19_SR_COMP.LAS",
            "licence": VOLVE_LICENCE,
            "attribution": "Equinor ASA / Andy McDonald Petrophysics-Python-Series mirror",
            "description": "North Sea well 15/9-19 SR composite petrophysical well log (LAS 2.0)",
        },
    ]

    return {
        "spe1": spe1,
        "spe9": spe9,
        "norne": norne,
        "volve": volve,
        "las": las,
    }


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def load_existing_manifest(manifest_path: Path) -> dict[str, dict]:
    if not manifest_path.exists():
        return {}
    try:
        data = json.loads(manifest_path.read_text(encoding="utf-8"))
        return {item["path"]: item for item in data.get("files", [])}
    except Exception:
        return {}


def download_one(
    spec: dict[str, str],
    out_dir: Path,
    expected_sha: str | None,
    force: bool,
) -> dict:
    dest = out_dir / spec["rel_path"]
    dest.parent.mkdir(parents=True, exist_ok=True)
    status = "downloaded"

    if dest.exists() and not force:
        actual_sha = sha256_file(dest)
        if expected_sha is None or actual_sha == expected_sha:
            status = "skipped"
            return {
                "path": spec["rel_path"],
                "source_url": spec["url"],
                "licence": spec["licence"],
                "attribution": spec["attribution"],
                "sha256": actual_sha,
                "size_bytes": dest.stat().st_size,
                "description": spec["description"],
                "downloaded_at": datetime.now(timezone.utc).isoformat(),
                "_status": status,
            }
        print(f"  [checksum mismatch] re-downloading {spec['rel_path']}", flush=True)

    req = urllib.request.Request(spec["url"], headers={"User-Agent": "PetroFlow-AI-DatasetFetcher/1.0"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = resp.read()
    dest.write_bytes(data)
    actual_sha = hashlib.sha256(data).hexdigest()

    if expected_sha and actual_sha != expected_sha:
        raise ValueError(
            f"SHA-256 mismatch for {spec['rel_path']}: expected {expected_sha}, got {actual_sha}"
        )

    return {
        "path": spec["rel_path"],
        "source_url": spec["url"],
        "licence": spec["licence"],
        "attribution": spec["attribution"],
        "sha256": actual_sha,
        "size_bytes": len(data),
        "description": spec["description"],
        "downloaded_at": datetime.now(timezone.utc).isoformat(),
        "_status": status,
    }


def main() -> int:
    catalog = build_catalog()
    parser = argparse.ArgumentParser(description="Fetch real public oil & gas datasets for PetroFlow AI")
    parser.add_argument(
        "dataset",
        nargs="?",
        default="all",
        choices=["all", *catalog.keys()],
        help="Dataset group to fetch (default: all)",
    )
    parser.add_argument("--out", default="./datasets", help="Output directory (default: ./datasets)")
    parser.add_argument("--force", action="store_true", help="Re-download even if file exists")
    parser.add_argument("--workers", type=int, default=8, help="Concurrent download workers")
    parser.add_argument(
        "--write-manifest",
        action="store_true",
        help="Write/update datasets/manifest.json after downloading",
    )
    args = parser.parse_args()

    out_dir = Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = out_dir / "manifest.json"
    existing = load_existing_manifest(manifest_path)

    groups = list(catalog.keys()) if args.dataset == "all" else [args.dataset]
    specs = [spec for g in groups for spec in catalog[g]]

    print(f"Fetching {len(specs)} file(s) for [{', '.join(groups)}] into {out_dir} ...", flush=True)
    results: list[dict] = []
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futs = {
            pool.submit(
                download_one,
                spec,
                out_dir,
                existing.get(spec["rel_path"], {}).get("sha256"),
                args.force,
            ): spec
            for spec in specs
        }
        for fut in as_completed(futs):
            rec = fut.result()
            st = rec.pop("_status")
            print(f"  [{st:10s}] {rec['path']} ({rec['size_bytes']:,} B)", flush=True)
            results.append(rec)

    results.sort(key=lambda r: r["path"])
    total_bytes = sum(r["size_bytes"] for r in results)
    print(f"Done: {len(results)} files, {total_bytes / (1024 * 1024):.2f} MB total.", flush=True)

    if args.write_manifest:
        # Preserve entries from other groups or derived files if partial run
        merged = dict(existing)
        for rec in results:
            merged[rec["path"]] = rec
        ordered = [merged[k] for k in sorted(merged.keys())]
        manifest = {
            "schema_version": 1,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "total_files": len(ordered),
            "total_bytes": sum(r["size_bytes"] for r in ordered),
            "files": ordered,
        }
        manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        print(f"Wrote manifest: {manifest_path}", flush=True)

    return 0


if __name__ == "__main__":
    sys.exit(main())
