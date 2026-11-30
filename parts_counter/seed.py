"""Build the small inspectable Relate snapshot from the synthetic catalog."""

import argparse
import json
from pathlib import Path

import relate

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "fixtures" / "catalog.json"
FIXTURE = ROOT / "fixtures" / "counter.rl"
NODE_TYPES = ("Kit", "Model", "Capability", "Item", "Approval", "Reservation")
LINK_TYPES = {
    "HAS_HOST": ("Kit", "Model"),
    "REQUIRES": ("Kit", "Capability"),
    "STOCKED_WITH": ("Kit", "Item"),
    "INSTANCE_OF": ("Item", "Model"),
    "FOR_PART": ("Approval", "Model"),
    "FOR_HOST": ("Approval", "Model"),
    "PROVIDES": ("Approval", "Capability"),
    "NEEDS_ADAPTER": ("Approval", "Model"),
    "HOLDS": ("Reservation", "Item"),
}


def build(path: Path) -> None:
    if path.suffix != ".rl":
        raise ValueError("Choose a .rl output path.")
    if path.exists():
        raise FileExistsError(f"Refusing to overwrite {path}")
    data = json.loads(CATALOG.read_text(encoding="utf-8"))
    with relate.connect(str(path)) as db:
        db.autocommit = False
        for label in NODE_TYPES:
            for node in data[label]:
                db.execute(f"CREATE (n:{label} $properties)", {"properties": node})
        for name, (left, right) in LINK_TYPES.items():
            for source, target in data["links"][name]:
                db.execute(
                    f"MATCH (a:{left} {{id: $source}}), (b:{right} {{id: $target}}) "
                    f"CREATE (a)-[:{name}]->(b)",
                    {"source": source, "target": target},
                )
        db.commit()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    build(args.output)
    print(f"Built {args.output}")
