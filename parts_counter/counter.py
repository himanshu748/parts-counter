"""Resolve approved routes and reserve the exact items in one Relate transaction."""

import os
from contextlib import closing, contextmanager
from dataclasses import dataclass
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory

import relate

from . import catalog
from .seed import FIXTURE, ROOT

WORKING_DB = ROOT / ".local" / "counter.rl"

APPROVALS = """
MATCH (k:Kit {id: $kit})-[:HAS_HOST]->(host:Model),
      (k)-[:REQUIRES]->(capability:Capability),
      (k)-[:STOCKED_WITH]->(item:Item)-[:INSTANCE_OF]->(part:Model {role: 'capture'}),
      (approval:Approval)-[:FOR_PART]->(part),
      (approval)-[:FOR_HOST]->(host),
      (approval)-[:PROVIDES]->(capability)
OPTIONAL MATCH (approval)-[:NEEDS_ADAPTER]->(adapter:Model)
RETURN approval.id AS approval, approval.route AS route, approval.evidence AS evidence,
       approval.summary AS summary, part.name AS part, item.id AS capture,
       adapter.id AS adapter_model, adapter.name AS adapter_name,
       EXISTS { MATCH (:Reservation)-[:HOLDS]->(item) } AS capture_held
ORDER BY approval.id, item.id
"""

ADAPTERS = """
MATCH (:Kit {id: $kit})-[:STOCKED_WITH]->(item:Item)-[:INSTANCE_OF]->(:Model {id: $model})
RETURN item.id AS id, EXISTS { MATCH (:Reservation)-[:HOLDS]->(item) } AS held
ORDER BY item.id
"""

HOLD_ITEM = """
MATCH (r:Reservation {id: $loan}), (i:Item {id: $item})
WHERE NOT EXISTS { MATCH (:Reservation)-[:HOLDS]->(i) }
CREATE (r)-[:HOLDS]->(i)
RETURN i.id AS id
"""


class UnknownKit(ValueError):
    pass


class NotReady(ValueError):
    pass


@dataclass(frozen=True)
class Route:
    kind: str
    capture: str
    part: str
    adapter: str | None
    adapter_name: str | None
    approval: str
    evidence: str
    summary: str
    unavailable: tuple[str, ...]

    @property
    def items(self) -> tuple[str, ...]:
        return (self.capture, self.adapter) if self.adapter else (self.capture,)


@dataclass(frozen=True)
class Decision:
    kit: str
    name: str
    status: str
    route: Route | None = None
    note: str = ""


def working_db(path: Path = WORKING_DB) -> Path:
    path = path.resolve()
    if path == FIXTURE.resolve():
        raise ValueError("Use a working copy; the bundled fixture is read-only.")
    if path.suffix != ".rl":
        raise ValueError("Use a .rl working-copy path.")
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=path.parent) as folder:
            initial = Path(folder) / "initial.rl"
            copyfile(FIXTURE, initial)
            try:
                os.link(initial, path)
            except FileExistsError:
                pass
    return path


def kits(path: Path) -> list[dict[str, str]]:
    with closing(relate.connect(str(path), read_only=True)) as db:
        return [
            dict(row)
            for row in db.execute("MATCH (k:Kit) RETURN k.id AS id, k.name AS name ORDER BY k.name")
        ]


def _routes(db: relate.Connection, kit: str) -> list[Route]:
    options = []
    for row in db.execute(APPROVALS, {"kit": kit}):
        unavailable = (f"{row['capture']} is reserved",) if row["capture_held"] else ()
        adapters = []
        if row["route"] == "direct" and row["adapter_model"] is None:
            adapters = [(None, unavailable)]
        elif row["route"] == "adapter" and row["adapter_model"] is not None:
            adapters = [
                (
                    adapter["id"],
                    unavailable + ((f"{adapter['id']} is reserved",) if adapter["held"] else ()),
                )
                for adapter in db.execute(ADAPTERS, {"kit": kit, "model": row["adapter_model"]})
            ]
            if not adapters:
                adapters = [(None, unavailable + (f"No {row['adapter_model']} stocked for this kit",))]
        for adapter, blockers in adapters:
            options.append(
                Route(
                    row["route"],
                    row["capture"],
                    row["part"],
                    adapter,
                    row["adapter_name"],
                    row["approval"],
                    row["evidence"],
                    row["summary"],
                    blockers,
                )
            )
    return sorted(
        options,
        key=lambda route: (
            bool(route.unavailable), route.kind != "direct",
            route.capture, route.adapter or "", route.approval,
        ),
    )


def _check(db: relate.Connection, kit: str) -> Decision:
    names = list(db.execute("MATCH (k:Kit {id: $kit}) RETURN k.name AS name", {"kit": kit}))
    if not names:
        raise UnknownKit(f"No such kit: {kit}")
    choices = _routes(db, kit)
    checked_out = list(db.execute(
        "MATCH (r:Reservation)-[:FOR_KIT]->(:Kit {id: $kit}) RETURN r.id AS loan", {"kit": kit},
    ))
    if checked_out:
        return Decision(
            kit, names[0]["name"], "not-ready", choices[0] if choices else None,
            f"Kit already checked out under {checked_out[0]['loan']}.",
        )
    if not choices:
        return Decision(kit, names[0]["name"], "unknown")
    selected = choices[0]
    return Decision(kit, names[0]["name"], "not-ready" if selected.unavailable else "ready", selected)


def check(path: Path, kit: str) -> Decision:
    with closing(relate.connect(str(path), read_only=True)) as db:
        return _check(db, kit)


def _hold(db: relate.Connection, loan: str, item: str) -> None:
    rows = list(db.execute(HOLD_ITEM, {"loan": loan, "item": item}))
    if len(rows) != 1:
        raise NotReady(f"Could not reserve {item}. No items were reserved.")


@contextmanager
def transaction(path: Path):
    with closing(relate.connect(str(working_db(path)))) as db:
        db.autocommit = False
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise


def reserve(path: Path, kit: str) -> tuple[str, Decision]:
    with transaction(path) as db:
        result = _check(db, kit)
        if result.status != "ready" or result.route is None:
            raise NotReady(f"{kit}: {result.status}. No items were reserved.")
        loan = f"loan-{kit}"
        if list(db.execute("MATCH (r:Reservation {id: $loan}) RETURN r.id", {"loan": loan})):
            raise NotReady(f"Reservation {loan} already exists. No items were reserved.")
        db.execute(
            "MATCH (k:Kit {id: $kit}) CREATE (:Reservation {id: $loan})-[:FOR_KIT]->(k)",
            {"kit": kit, "loan": loan},
        )
        for item in result.route.items:
            _hold(db, loan, item)
    return loan, result


def export_catalog(path: Path):
    with closing(relate.connect(str(path), read_only=True)) as db:
        return catalog.snapshot(db)


def import_catalog(path: Path, data):
    clean = catalog.validate(data)
    with transaction(path) as db:
        db.execute("MATCH (n) DETACH DELETE n")
        catalog.write(db, clean)


def _upsert(db, label, node, links):
    ident = node["id"]
    snapshot = catalog.snapshot(db)
    snapshot[label] = [old for old in snapshot[label] if old["id"] != ident] + [node]
    for kind, (left, _) in catalog.LINK_TYPES.items():
        if left == label:
            snapshot["links"][kind] = [
                pair for pair in snapshot["links"][kind] if pair[0] != ident
            ] + links.get(kind, [])
    catalog.validate(snapshot)
    db.execute(f"MATCH (n:{label} {{id: $id}}) DETACH DELETE n", {"id": ident})
    catalog.write(db, {label: [node], "links": links})


def save_approval(path: Path, approval: str, part: str, host: str, capability: str,
                  adapter: str, evidence: str, summary: str) -> None:
    node = {
        "id": approval, "route": "adapter" if adapter else "direct",
        "evidence": evidence, "summary": summary,
    }
    links = {
        "FOR_PART": [[approval, part]],
        "FOR_HOST": [[approval, host]],
        "PROVIDES": [[approval, capability]],
        "NEEDS_ADAPTER": [[approval, adapter]] if adapter else [],
    }
    with transaction(path) as db:
        _upsert(db, "Approval", node, links)


def save_hold(path: Path, loan: str, items: list[str]) -> None:
    with transaction(path) as db:
        if list(db.execute(
            "MATCH (:Reservation {id: $loan})-[:FOR_KIT]->(k:Kit) RETURN k.id", {"loan": loan},
        )):
            raise NotReady("Return this checked-out kit first. Only manual holds can be edited.")
        _upsert(db, "Reservation", {"id": loan}, {"HOLDS": [[loan, item] for item in items]})


def return_loan(path: Path, loan: str) -> None:
    with transaction(path) as db:
        if not list(db.execute(
            "MATCH (r:Reservation {id: $loan}) RETURN r.id", {"loan": loan},
        )):
            raise NotReady(f"No such reservation: {loan}")
        db.execute("MATCH (r:Reservation {id: $loan}) DETACH DELETE r", {"loan": loan})
