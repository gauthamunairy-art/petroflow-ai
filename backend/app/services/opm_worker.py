from __future__ import annotations

import sys
from pathlib import Path


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: python -m app.services.opm_worker CASE.DATA", file=sys.stderr)
        return 2

    deck = Path(sys.argv[1]).resolve()
    if not deck.is_file():
        print(f"deck not found: {deck}", file=sys.stderr)
        return 2

    try:
        from opm.simulators import BlackOilSimulator
    except Exception as exc:
        print(f"cannot import OPM simulator: {exc}", file=sys.stderr)
        return 3

    try:
        return int(BlackOilSimulator(str(deck)).run())
    except Exception as exc:
        print(f"OPM simulator raised an exception: {exc}", file=sys.stderr)
        return 4


if __name__ == "__main__":
    raise SystemExit(main())