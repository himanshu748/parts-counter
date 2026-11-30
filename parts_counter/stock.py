"""Map flat stock sheets to physical assets without granting compatibility."""

import csv
import io
from collections import defaultdict

from .catalog import CatalogError


def read(text, mode, target, data):
    if mode not in ("stock", "snipe-it"):
        raise CatalogError(["CSV format: choose stock or snipe-it."])
    snipe = mode == "snipe-it"
    required = ("Asset Tag", "Model", "Status", "Assigned To") if snipe else (
        "kit_id", "item_id", "model_id",
    )
    models = {m["id"] for m in data["Model"]}
    model_names = defaultdict(list)
    for model in data["Model"]:
        model_names[model["name"]].append(model["id"])
    kits = {k["id"] for k in data["Kit"]}
    existing = dict(data["links"]["INSTANCE_OF"])
    reader = csv.DictReader(io.StringIO(text.removeprefix("\ufeff"), newline=""), strict=True)
    errors, rows, seen = [], [], set()
    try:
        fields = reader.fieldnames or []
        if missing := sorted(set(required) - set(fields)):
            raise CatalogError([f"CSV header: missing {', '.join(missing)}."])
        if len(set(fields)) != len(fields):
            raise CatalogError(["CSV header: column names must be unique."])
        for raw in reader:
            loc = f"CSV line {reader.line_num}"
            if None in raw or any(value is None for value in raw.values()):
                errors.append(f"{loc}: wrong number of columns.")
                continue
            row = {key: value.strip() for key, value in raw.items()}
            if snipe:
                tag, name, status, assigned = (row[k] for k in required)
                kit = target
                if assigned or status.casefold() != "ready to deploy":
                    errors.append(f"{loc}: only unassigned Ready to Deploy assets can be imported.")
                    continue
                candidates = model_names[name]
                if len(candidates) != 1:
                    errors.append(f"{loc}: model name {name!r} must match exactly one catalog model.")
                    continue
                model_id = candidates[0]
            else:
                kit, tag, model_id = (row[k] for k in required)
            if kit not in kits:
                errors.append(f"{loc}: unknown kit {kit!r}.")
            elif not tag:
                errors.append(f"{loc}: asset ID is required.")
            elif model_id not in models:
                errors.append(f"{loc}: unknown model {model_id!r}.")
            elif tag in existing and existing[tag] != model_id:
                errors.append(f"{loc}: asset {tag!r} already maps to {existing[tag]!r}.")
            elif (kit, tag) in seen:
                errors.append(f"{loc}: duplicate kit and asset pair.")
            else:
                seen.add((kit, tag))
                existing[tag] = model_id
                rows.append((kit, tag, model_id))
    except csv.Error as exc:
        raise CatalogError([f"CSV line {reader.line_num}: {exc}."]) from exc
    if not rows and not errors:
        errors.append("CSV: include at least one stock row.")
    if errors:
        raise CatalogError(errors)
    return rows
