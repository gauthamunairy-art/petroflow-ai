# Running PetroFlow AI v2 Locally

## 1. Real Public Oil & Gas Datasets (Already Downloaded)
All real public benchmarks (`Equinor Volve Excel`, `OPM SPE1`, `OPM SPE9`, `OPM Norne`, and `Volve LAS well logs`) are downloaded under `datasets/` and verified via SHA-256 in `datasets/manifest.json`.
To re-verify or re-download at any time:
```powershell
python scripts/fetch_datasets.py
```

## 2. Start the Hardened FastAPI Backend (Port 8000)
```powershell
cd backend
$env:PYTHONPATH = "."
.\.venv\Scripts\python.exe -m uvicorn petroflow.api.app:app --host 127.0.0.1 --port 8000
```
- API Docs: `http://127.0.0.1:8000/api/docs`
- Health / NIM Quota: `http://127.0.0.1:8000/api/v1/system/health`
- Run backend test suite:
```powershell
cd backend
$env:PYTHONPATH = "."
.\.venv\Scripts\python.exe -m pytest tests/test_v2_platform.py -v
```

## 3. Start the Modern 3D WebGL Frontend (Port 3000)
In a second terminal:
```powershell
cd frontend
npm run dev
```
Or run the verified production build:
```powershell
cd frontend
npm run start
```
Open **`http://localhost:3000`** in your browser.

### Quickstart in the UI
1. Click **Load & Run** on **Equinor Volve Field (Excel)**, **SPE9 Waterflood (26 Wells)**, **SPE1**, or **Norne** — or click **+ New Study** to drop your own `.xlsx`, `.xls`, `.csv`, `.DATA`, `.INC`, `.GRDECL`, `.zip`, `.las`, or `.pdf` files.
2. Explore the **3D Workstation** (interactive Three.js `InstancedMesh` grid, Viridis/Turbo colormaps, `K`-layer slice, timestep playback, wellbore pipes).
3. Switch tabs for **Subsurface Physics** (Buckley-Leverett + Welge, Vogel IPR, Arps Hyperbolic Decline, Tornado Sensitivity), **Well Placement & FDP** (SPE-PRMS P90/P50/P10, Scenario Comparison, Ranked Infill Sweet-Spots, CRM), **QC & Approvals**, and **DAG & Exports** (`.INC` Schedule Patch, PDF Decision Brief, CSV, `study_manifest.json`).
4. Click **What-If Copilot** in the top bar to ask live sensitivity questions (e.g., *"What if oil drops to $55/bbl?"*).
