"""JSON catalog contract, validation, and graph import/export."""

from collections import Counter
from datetime import date

NODE_FIELDS = {
    "Kit": ("id", "name"),
    "Model": ("id", "name", "role"),
    "Capability": ("id", "name"),
    "Item": ("id",),
    "Approval": ("id", "route", "evidence", "summary"),
    "Reservation": ("id",),
}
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
    "FOR_KIT": ("Reservation", "Kit"),
}
LINK_ROLES = {"HAS_HOST": "host", "FOR_PART": "capture", "FOR_HOST": "host", "NEEDS_ADAPTER": "adapter"}


class CatalogError(ValueError):
    def __init__(self, errors):
        self.errors = tuple(errors)
        super().__init__("\n".join(self.errors))


def validate(data):
    if not isinstance(data, dict):
        raise CatalogError(["Catalog: expected a JSON object."])
    errors = [f"Catalog.{key}: unsupported section." for key in data.keys() - (NODE_FIELDS.keys() | {"links"})]
    if "Kit" not in data:
        errors.append("Catalog.Kit: include an explicit list (empty is allowed).")
    clean = {label: [] for label in NODE_FIELDS}
    ids = {label: {} for label in NODE_FIELDS}
    positions = {}
    for label, fields in NODE_FIELDS.items():
        rows = data.get(label, [])
        if not isinstance(rows, list):
            errors.append(f"{label}: expected a list.")
            continue
        for n, row in enumerate(rows, start=1):
            loc = f"{label}[{n}]"
            if not isinstance(row, dict):
                errors.append(f"{loc}: expected an object.")
                continue
            optional = {"due_on"} if label == "Reservation" else set()
            for key in row.keys() - (set(fields) | optional):
                errors.append(f"{loc}.{key}: unsupported field.")
            if any(not isinstance(row.get(f), str) or not row[f].strip() for f in fields):
                for field in fields:
                    value = row.get(field)
                    if not isinstance(value, str) or not value.strip():
                        errors.append(f"{loc}.{field}: expected nonempty text.")
                continue
            key = row["id"]
            if key in ids[label]:
                errors.append(f"{loc}.id: duplicate {label} ID {key!r}.")
                continue
            if label == "Model" and row["role"] not in ("host", "capture", "adapter"):
                errors.append(f"{loc}.role: expected host, capture, or adapter.")
            if label == "Approval" and row["route"] not in ("direct", "adapter"):
                errors.append(f"{loc}.route: expected direct or adapter.")
            selected = {field: row[field] for field in fields}
            if "due_on" in optional and "due_on" in row:
                value = row["due_on"]
                try:
                    if date.fromisoformat(value).isoformat() != value:
                        raise ValueError
                except (TypeError, ValueError):
                    errors.append(f"{loc}.due_on: expected a valid YYYY-MM-DD return date.")
                else:
                    selected["due_on"] = value
            clean[label].append(selected)
            ids[label][key] = selected
            positions[label, key] = loc

    raw_links = data.get("links", {})
    if not isinstance(raw_links, dict):
        errors.append("links: expected a JSON object.")
        raw_links = {}
    errors.extend(f"links.{kind}: unsupported relationship." for kind in raw_links.keys() - LINK_TYPES.keys())
    links = {kind: [] for kind in LINK_TYPES}
    counts = Counter()
    held, checked_out = set(), set()
    for kind, (left, right) in LINK_TYPES.items():
        rows = raw_links.get(kind, [])
        if not isinstance(rows, list):
            errors.append(f"links.{kind}: expected a list.")
            continue
        seen = set()
        for n, pair in enumerate(rows, start=1):
            loc = f"links.{kind}[{n}]"
            if not isinstance(pair, list) or len(pair) != 2 or not all(isinstance(x, str) for x in pair):
                errors.append(f"{loc}: expected [source ID, target ID].")
                continue
            source, target = pair
            for value, label in ((source, left), (target, right)):
                if value not in ids[label]:
                    errors.append(f"{loc}: unknown {label} {value!r}.")
            if tuple(pair) in seen:
                errors.append(f"{loc}: duplicate relationship.")
                continue
            seen.add(tuple(pair))
            required_role = LINK_ROLES.get(kind)
            if required_role and target in ids[right] and ids[right][target]["role"] != required_role:
                errors.append(f"{loc}: target must be a {required_role} model.")
            if kind == "HOLDS":
                if target in held:
                    errors.append(f"{loc}: item {target!r} is already held by another reservation.")
                held.add(target)
            if kind == "FOR_KIT":
                if target in checked_out:
                    errors.append(f"{loc}: kit {target!r} already has a checkout.")
                checked_out.add(target)
            counts[kind, source] += 1
            links[kind].append(pair)

    def require(label, key, kind, low, high):
        count = counts[kind, key]
        if count < low or (high is not None and count > high):
            expected = f"at least {low}" if high is None else str(low) if low == high else f"{low}–{high}"
            errors.append(f"{positions[label, key]}: expected {expected} {kind} link(s), found {count}.")

    for label, mandatory in {
        "Kit": ("HAS_HOST", "REQUIRES"),
        "Item": ("INSTANCE_OF",),
        "Approval": ("FOR_PART", "FOR_HOST", "PROVIDES"),
    }.items():
        for key in ids[label]:
            for kind in mandatory:
                require(label, key, kind, 1, 1)
    for key, approval in ids["Approval"].items():
        count = int(approval["route"] == "adapter")
        require("Approval", key, "NEEDS_ADAPTER", count, count)
    for key in ids["Reservation"]:
        require("Reservation", key, "HOLDS", 1, None)
        require("Reservation", key, "FOR_KIT", 0, 1)
    if errors:
        raise CatalogError(errors)
    clean["links"] = links
    return clean


def write(db, data):
    for label in NODE_FIELDS:
        for node in data.get(label, []):
            db.execute(f"CREATE (n:{label} $properties)", {"properties": node})
    for name, (left, right) in LINK_TYPES.items():
        for source, target in data.get("links", {}).get(name, []):
            db.execute(
                f"MATCH (a:{left} {{id: $source}}), (b:{right} {{id: $target}}) "
                f"CREATE (a)-[:{name}]->(b)",
                {"source": source, "target": target},
            )


def snapshot(db):
    result = {}
    for label in NODE_FIELDS:
        result[label] = [
            row["node"]
            for row in db.execute(f"MATCH (n:{label}) RETURN properties(n) AS node ORDER BY n.id")
        ]
    result["links"] = {}
    for name, (left, right) in LINK_TYPES.items():
        rows = db.execute(
            f"MATCH (a:{left})-[:{name}]->(b:{right}) "
            "RETURN a.id AS source, b.id AS target ORDER BY a.id, b.id"
        )
        result["links"][name] = [[row["source"], row["target"]] for row in rows]
    return result
