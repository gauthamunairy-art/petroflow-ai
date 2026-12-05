# PetroFlow AI — Full Application Simulation Test Runner (PowerShell)
#
# Runs the complete test suite for testing the entire application on real
# oil and gas data (SPE1 / SPE9 decks):
#
#   1. Backend unit tests (archive security, intake/audit, economics,
#      physics guardrails, NIM rate limiter)
#   2. Backend simulation E2E tests (full pipeline on SPE1 + SPE9 decks)
#   3. Backend simulation output validation (NPV, P10/P50/P90, tornado,
#      top-3, physics guardrails, surrogate quality)
#   4. Backend gap recovery tests (AWAITING_GAPS -> gaps endpoint -> resume)
#
# Prerequisites:
#   - Backend dependencies installed:  pip install -e .   (from backend/)
#   - Backend NOT required running (tests call run_study() directly)
#
# Usage (from C:\Users\gauth\Documents\Project_002\backend):
#   .\run_simulation_tests.ps1
#

$ErrorActionPreference = "Stop"
$backendDir = (Get-Item .).FullName
Write-Host "PetroFlow AI — Full Application Simulation Test Runner" -ForegroundColor Cyan
Write-Host "Backend directory: $backendDir" -ForegroundColor Gray
Write-Host ""

# ------------------------------------------------------------------
# 1. Run ALL backend tests (unit + simulation E2E + validation + gaps)
# ------------------------------------------------------------------
Write-Host "==> Running backend test suite..." -ForegroundColor Yellow
$testResult = & python -m pytest tests/ -v --tb=short -p no:cacheprovider @args
if ($LASTEXITCODE -ne 0) {
    Write-Host "BACKEND TESTS FAILED" -ForegroundColor Red
    exit $LASTEXITCODE
}
Write-Host "All backend tests passed." -ForegroundColor Green
Write-Host ""

# ------------------------------------------------------------------
# 2. Show test summary by module
# ------------------------------------------------------------------
Write-Host "==> Test summary by module:" -ForegroundColor Yellow
& python -m pytest tests/ -v --tb=short -p no:cacheprovider --tb=no -q | Select-String -Pattern "passed|failed|error" | Select-Object -Last 5
Write-Host ""

Write-Host "Full application simulation test suite COMPLETE." -ForegroundColor Green
