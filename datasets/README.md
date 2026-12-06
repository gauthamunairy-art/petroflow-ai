# PetroFlow AI — Public Oil & Gas Datasets

This directory holds real, open-licensed reservoir simulation decks, North Sea field production history, and wireline well logs used for development, demos, and end-to-end validation of **PetroFlow AI**.

## Quick Reproduction

Large raw files (`datasets/opm/`, `datasets/volve/*.xlsx`, `datasets/las/`) are excluded from Git via `.gitignore`. To download or verify all 68 raw files with SHA-256 checks:

```powershell
python scripts/fetch_datasets.py all
```

Download a single group (`spe1`, `spe9`, `norne`, `volve`, `las`):

```powershell
python scripts/fetch_datasets.py spe9
```

Tracked in Git for fast UI demos and provenance:
- `datasets/README.md`
- `datasets/manifest.json`
- `datasets/volve/volve_monthly_production.csv`

---

## Dataset Inventory

| Dataset | Path | Size | Dimensions / Records | Unit System | Licence |
|---|---|---:|---|---|---|
| **SPE1** (Cases 1 & 2) | `datasets/opm/spe1/` | 23.3 KB (2 files) | `10 × 10 × 3` (300 cells) | `FIELD` (ft, psia, STB/d, Mscf/d) | ODbL / OPM `opm-data` |
| **SPE9** (CP & Cartesian) | `datasets/opm/spe9/` | 967.7 KB (5 files) | `24 × 25 × 15` (9,000 cells) | `FIELD` (ft, psia, STB/d, Mscf/d) | ODbL / OPM `opm-data` |
| **Norne** (ATW 2013) | `datasets/opm/norne/` | 27.84 MB (58 files) | `46 × 112 × 22` (113,344 cells) | `METRIC` (m, bar, Sm³/d) | Norne Benchmark Open Licence (NTNU / Equinor / OPM) |
| **Volve Production** (raw) | `datasets/volve/Volve_production_data.xlsx` | 2.23 MB | Daily: 15,634 rows × 24 cols; Monthly: 527 rows × 10 cols (7 wells, 2007–2016) | Metric (Sm³, bar, °C, hrs) | Equinor Volve Data Village Open Data Licence |
| **Volve Monthly CSV** (derived) | `datasets/volve/volve_monthly_production.csv` | 40.7 KB | 533 rows × 14 cols (monthly per-well aggregate) | Metric (Sm³, bar, °C, hrs) | Equinor Volve Data Village Open Data Licence |
| **Well 15/9-F-11 A** (LAS) | `datasets/las/15_9-F-11A.las` | 8.29 MB | 35,735 rows (188.5–3761.9 m), 22 curves | Depth: `M`; `GR` (API), `NPHI` (v/v), `DT`/`DTS` (us/ft), `DRHO` (g/cm³), `CALI`/`BS` (in) | Equinor Volve Data Village Open Data Licence |
| **Well 15/9-19 SR** (LAS) | `datasets/las/15-9-19_SR_COMP.las` | 2.53 MB | 29,754 rows (102.2–4636.5 m), 8 curves | Depth: `M`; `GR` (GAPI), `DEN` (g/cc), `NEU` (%), `AC` (us/f), `RDEP`/`RMED` (ohmm), `CALI` (in) | Equinor Volve Data Village Open Data Licence |

---

## Key Schemas & Units

### 1. Equinor Volve Production (`Volve_production_data.xlsx` & `volve_monthly_production.csv`)
- **Wells (7)**: `15/9-F-1 C`, `15/9-F-11`, `15/9-F-12`, `15/9-F-14`, `15/9-F-15 D`, `15/9-F-4`, `15/9-F-5` (`WELL_TYPE`: `OP` oil producer, `WI` water injector).
- **Daily sheet columns**: `DATEPRD`, `NPD_WELL_BORE_NAME`, `WELL_TYPE`, `ON_STREAM_HRS` (hrs), `AVG_DOWNHOLE_PRESSURE` (bar), `AVG_DOWNHOLE_TEMPERATURE` (°C), `AVG_DP_TUBING` (bar), `AVG_ANNULUS_PRESS` (bar), `AVG_CHOKE_SIZE_P` (%), `AVG_WHP_P` (bar), `AVG_WHT_P` (°C), `BORE_OIL_VOL` (Sm³), `BORE_GAS_VOL` (Sm³), `BORE_WAT_VOL` (Sm³), `BORE_WI_VOL` (Sm³).
- **Derived monthly CSV columns**: `YEAR_MONTH`, `NPD_WELL_BORE_NAME`, `WELL_TYPE`, `ON_STREAM_HRS`, `BORE_OIL_VOL`, `BORE_GAS_VOL`, `BORE_WAT_VOL`, `BORE_WI_VOL`, `AVG_DOWNHOLE_PRESSURE`, `AVG_DOWNHOLE_TEMPERATURE`, `AVG_WHP_P`, `AVG_WHT_P`, `AVG_CHOKE_SIZE_P`, `DAYS_RECORDED`.

### 2. OPM ECLIPSE Decks (`SPE1`, `SPE9`, `Norne`)
- **SPE1**: `SPE1CASE1.DATA` & `SPE1CASE2.DATA` — self-contained (0 INCLUDEs), `FIELD` units, `DIMENS 10 10 3`, 3-phase black-oil gas injection (1 producer + 1 gas injector).
- **SPE9**: `SPE9_CP.DATA` (includes `SPE9.GRDECL` + `PERMVALUES.DATA`) and `SPE9.DATA` (includes `TOPSVALUES.DATA` + `PERMVALUES.DATA`), `FIELD` units, `DIMENS 24 25 15`, dipping heterogeneous reservoir (25 producers + 1 water injector).
- **Norne**: `NORNE_ATW2013.DATA` + all 57 `INCLUDE/` files (`GRID/`, `FAULT/`, `PETRO/`, `PVT/`, `RELPERM/`, `SUMMARY/`, `VFP/`, `BC0407_HIST01122006.SCH`), `METRIC` units, `DIMENS 46 112 22`.

## Attribution
- **OPM `opm-data`**: Open Porous Media Initiative (`https://github.com/OPM/opm-data`).
- **Volve Field Data Village**: Equinor ASA (formerly Statoil), released under the Equinor Open Data Licence; mirrored via `yohanesnuwara/MLGeo` and `andymcdgeo/Petrophysics-Python-Series`.
