"""Build the small inspectable Relate snapshot from the synthetic catalog."""

import argparse
import json
from pathlib import Path

import relate

from . import catalog

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "fixtures" / "catalog.json"
FIXTURE = ROOT / "fixtures" / "counter.rl"


def build(path: Path) -> None:
    if path.suffix != ".rl":
        raise ValueError("Choose a .rl output path.")
    if path.exists():
        raise FileExistsError(f"Refusing to overwrite {path}")
    data = catalog.validate(json.loads(CATALOG.read_text(encoding="utf-8")))
    with relate.connect(str(path)) as db:
        db.autocommit = False
        catalog.write(db, data)
        db.commit()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    build(args.output)
    print(f"Built {args.output}")
