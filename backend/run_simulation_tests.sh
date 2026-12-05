#!/usr/bin/env bash
# PetroFlow AI — Full Application Simulation Test Runner (Bash / Git Bash)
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
#   ./run_simulation_tests.sh
#

set -euo pipefail

BACKEND_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$BACKEND_DIR"

echo "============================================================"
echo "  PetroFlow AI — Full Application Simulation Test Runner"
echo "  Backend directory: $BACKEND_DIR"
echo "============================================================"
echo ""

echo "==> Running backend test suite..."
echo ""

python -m pytest tests/ -v --tb=short -p no:cacheprovider "$@"

TEST_EXIT=$?

if [ $TEST_EXIT -ne 0 ]; then
    echo ""
    echo "============================================================"
    echo "  BACKEND TESTS FAILED (exit code: $TEST_EXIT)"
    echo "============================================================"
    exit $TEST_EXIT
fi

echo ""
echo "============================================================"
echo "  All backend tests passed."
echo "============================================================"

echo ""
echo "==> Test summary by module:"
python -m pytest tests/ --tb=short -p no:cacheprovider -q 2>&1 | tail -5

echo ""
echo "Full application simulation test suite COMPLETE."
