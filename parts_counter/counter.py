"""Resolve approved routes and reserve the exact items in one Relate transaction."""

import os
from contextlib import closing, contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory

import relate

from . import catalog, stock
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
       host.name AS host, capability.name AS capability,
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
    host: str
    capability: str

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
    alternatives: tuple[Route, ...] = ()


def contention(path: Path, item_ids: tuple[str, ...], kit: str):
    with closing(relate.connect(str(path), read_only=True)) as db:
        return [dict(row) for row in db.execute(
            """
            MATCH (selected:Kit {id: $kit})-[:STOCKED_WITH]->(item:Item)
                  <-[:STOCKED_WITH]-(other:Kit)
            WHERE item.id IN $items AND other.id <> selected.id
            OPTIONAL MATCH (r:Reservation)-[:HOLDS]->(item)
            RETURN item.id AS item, other.id AS kit, other.name AS name,
                   r.id AS held_by ORDER BY item.id, other.name, other.id
            """,
            {"kit": kit, "items": list(item_ids)},
        )]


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
                    row["host"],
                    row["capability"],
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
            tuple(choices[1:]),
        )
    if not choices:
        return Decision(kit, names[0]["name"], "unknown")
    selected = choices[0]
    return Decision(
        kit, names[0]["name"], "not-ready" if selected.unavailable else "ready",
        selected, alternatives=tuple(choices[1:]),
    )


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


def _record(db, action, subject, items=(), detail=""):
    seq = db.execute("MATCH (e:CounterEvent) RETURN max(e.seq) AS last").single()["last"]
    db.execute(
        "CREATE (:CounterEvent $event)",
        {"event": {
            "seq": (seq or 0) + 1, "action": action, "subject": subject, "detail": detail,
            "time": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }},
    )
    for item in sorted(set(items)):
        db.execute(
            "MATCH (e:CounterEvent {seq: $seq}) "
            "MERGE (asset:AuditedAsset {id: $item}) CREATE (e)-[:TOUCHED]->(asset)",
            {"seq": (seq or 0) + 1, "item": item},
        )


def history(path: Path, item: str = "", limit: int = 25):
    with closing(relate.connect(str(path), read_only=True)) as db:
        return [dict(row) for row in db.execute(
            """
            MATCH (e:CounterEvent)
            WHERE $item = '' OR EXISTS {
                MATCH (e)-[:TOUCHED]->(:AuditedAsset {id: $item})
            }
            OPTIONAL MATCH (e)-[:TOUCHED]->(a:AuditedAsset)
            RETURN e.seq AS seq, e.action AS action, e.subject AS subject,
                   e.time AS time, e.detail AS detail, collect(a.id) AS items
            ORDER BY seq DESC LIMIT $limit
            """,
            {"item": item, "limit": limit},
        )]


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
        _record(db, "Checkout", kit, result.route.items,
                f"{result.route.approval} · {result.route.evidence}")
    return loan, result


def export_catalog(path: Path):
    with closing(relate.connect(str(path), read_only=True)) as db:
        return catalog.snapshot(db)


def import_catalog(path: Path, data):
    clean = catalog.validate(data)
    with transaction(path) as db:
        for label in catalog.NODE_FIELDS:
            db.execute(f"MATCH (n:{label}) DETACH DELETE n")
        catalog.write(db, clean)
        _record(db, "Catalog import", "Inventory replaced", detail=f"{len(clean['Kit'])} kits")


def import_stock(path: Path, text: str, mode: str = "stock", target: str = "") -> int:
    with transaction(path) as db:
        snapshot = catalog.snapshot(db)
        rows = stock.read(text, mode, target, snapshot)
        items = {item["id"] for item in snapshot["Item"]}
        stocked = {tuple(pair) for pair in snapshot["links"]["STOCKED_WITH"]}
        for kit, item, model in rows:
            if item not in items:
                catalog.write(db, {"Item": [{"id": item}], "links": {"INSTANCE_OF": [[item, model]]}})
                items.add(item)
            if (kit, item) not in stocked:
                catalog.write(db, {"links": {"STOCKED_WITH": [[kit, item]]}})
        _record(db, "Stock import", mode, [item for _, item, _ in rows], f"{len(rows)} rows")
    return len(rows)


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
        _record(db, "Approval saved", approval, detail=evidence)


def save_hold(path: Path, loan: str, items: list[str]) -> None:
    with transaction(path) as db:
        if list(db.execute(
            "MATCH (:Reservation {id: $loan})-[:FOR_KIT]->(k:Kit) RETURN k.id", {"loan": loan},
        )):
            raise NotReady("Return this checked-out kit first. Only manual holds can be edited.")
        previous = _held_items(db, loan)
        _upsert(db, "Reservation", {"id": loan}, {"HOLDS": [[loan, item] for item in items]})
        _record(db, "Manual hold saved", loan, (*previous, *items),
                f"Now holding: {', '.join(items)}")


def _held_items(db, loan):
    return [row["id"] for row in db.execute(
        "MATCH (:Reservation {id: $loan})-[:HOLDS]->(i:Item) RETURN i.id AS id",
        {"loan": loan},
    )]


def return_loan(path: Path, loan: str) -> None:
    with transaction(path) as db:
        if not list(db.execute(
            "MATCH (r:Reservation {id: $loan}) RETURN r.id", {"loan": loan},
        )):
            raise NotReady(f"No such reservation: {loan}")
        items = _held_items(db, loan)
        db.execute("MATCH (r:Reservation {id: $loan}) DETACH DELETE r", {"loan": loan})
        _record(db, "Return / release", loan, items)
