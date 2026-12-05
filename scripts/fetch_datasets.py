"""Download open-licensed reservoir benchmarks for testing (spec Section 7).

Downloads spe1 and spe9 from OPM/opm-data into `data/` for CI smoke tests and
end-to-end pipeline verification.  norne and Volve are larger and downloaded
on demand.
"""

from __future__ import annotations

import argparse
from pathlib import Path
import urllib.request

BASE = "https://raw.githubusercontent.com/OPM/opm-data/master"

SPE1_FILES = ["spe1.DATA", "spe1.inc", "spe1.fbe", "spe1.restart"]
SPE9_FILES = ["spe9.DATA"]


def _download(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(url) as resp, open(dest, "wb") as out:
        out.write(resp.read())
    print(f"  -> {dest}")


def fetch(name: str, out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    if name == "spe1":
        for f in SPE1_FILES:
            _download(f"{BASE}/spe1/{f}", out_dir / f)
    elif name == "spe9":
        for f in SPE9_FILES:
            _download(f"{BASE}/spe9/{f}", out_dir / f)
    elif name == "all":
        fetch("spe1", out_dir / "spe1")
        fetch("spe9", out_dir / "spe9")
    else:
        raise ValueError(f"unknown dataset: {name}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch OPM benchmark datasets")
    parser.add_argument("dataset", nargs="?", default="all", help="spe1 | spe9 | all")
    parser.add_argument("--out", default="./data", help="output directory")
    args = parser.parse_args()
    fetch(args.dataset, Path(args.out))


if __name__ == "__main__":
    main()
