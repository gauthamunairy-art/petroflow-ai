# PetroFlow AI — New Real Public Oil & Gas Test Dataset

All files in this folder are **100% real public upstream oil & gas datasets** sourced from open research and government repositories—completely separate from the built-in benchmarks (`SPE1`, `SPE9`, `Norne`, `Volve`).

Every folder and the all-in-one ZIP bundle has been verified through PetroFlow AI's ingestion, QC auditor, 4-track LAS correlation, and 3D TPFA-IMPES simulation engine (`0 errors`, `0 missing INCLUDEs`, `0.000%` material balance error).

---

## Folder Structure

| Path | Contents | Public Source | PetroFlow Screens Exercised |
| :--- | :--- | :--- | :--- |
| **`PetroFlow_Complete_Test_Bundle.zip`** | **One-click all-in-one hybrid archive** combining Egg Model 3D deck + 3 NLOG LAS logs + Draugen production CSV | Combined open datasets below | **ALL screens at once** (`hybrid_deck_and_production`: QC, 3D Model, 4-Track Well Logs, Simulate, 3D Results, Forecast/DCA, History Match, Nodal/ESP, Rig Schedule, 4-Scenario FDP, SPE-PRMS 500x MC, Exports, Full-Screen Agent Studio) |
| **`01_Egg_Model_3D_Waterflood/`** | `Egg_Model_ECL.DATA`, `ACTIVE.INC`, `MDARCY.INC`, `schedule_test.inc` (`60×60×7` fluvial channelized 3D waterflood, 8 injectors + 4 producers, METRIC) | TU Delft Egg Model (Jansen et al., 2014, *Geoscience Data Journal*, DOI: `10.1002/gdj3.21`) | ECLIPSE/OPM `.DATA`/`.INC` walker, 3D Model, 3D Results, Infill Ranking, Nodal/ESP, Rig Schedule, 4-Scenario FDP, `.INC` Patch Export |
| **`02_Dutch_North_Sea_LAS_Logs/`** | `L0506_comp.las` (`L05-06`), `L0507_comp.las` (`L05-07`), `L0509_comp.las` (`L05-B-01`) — real offshore composite LAS 2.0 logs (`GR`, `DT`, `RHOB`, `DRHO`, `NPHI`) | NLOG (Netherlands Oil & Gas Portal — Dutch North Sea Block L05) | Real `measured_las` 4-Track Well Log Correlation (`Interpret` screen), automated porosity & Net-to-Gross derivation |
| **`03_Draugen_North_Sea_Production/`** | `Draugen_SODIR_monthly_production.csv` & `.xlsx` — **396 monthly records (Oct 1993 – Sep 2026)** of real oil, gas & produced water | Norwegian Offshore Directorate (SODIR / FactPages open public data) | Tabular Excel/CSV production ingestion, Arps DCA EUR forecasting, water-cut diagnostics, after-tax cashflow & SPE-PRMS uncertainty |

---

## How to Test Every Feature in PetroFlow AI

1. **Test Everything in One Study (Recommended):**
   - Open **+ New Study** → **Upload Your Field Data** → set **Units: METRIC** → drop **`PetroFlow_Complete_Test_Bundle.zip`** → click **Create Study & Hand to Agent**.
   - PetroFlow detects `hybrid_deck_and_production` (`60×60×7` grid, `12` wells, `3` measured LAS logs, `396` production rows) with **0 errors**, runs the full 3D simulation & economics workflow, and hands control to the Agent Studio.
2. **Test Pure 3D Channelized Waterflood Deck:**
   - Drop all 4 files inside `01_Egg_Model_3D_Waterflood/` (set **Units: METRIC**).
3. **Test Missing-File QC Guardrail & Autonomous Agent Halt:**
   - Upload **only** `01_Egg_Model_3D_Waterflood/Egg_Model_ECL.DATA` first. PetroFlow will detect the 3 missing `INCLUDE` files (`ACTIVE.INC`, `MDARCY.INC`, `schedule_test.inc`), halt simulation (`AWAITING_DATA`), and prompt you to upload the missing files.
4. **Test Standalone Real Offshore Production History (33 Years):**
   - Drop `03_Draugen_North_Sea_Production/Draugen_SODIR_monthly_production.xlsx` (or `.csv`).
