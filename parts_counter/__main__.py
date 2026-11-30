"""Look up, reserve, return, and manage offline equipment catalogs."""

import argparse
import json
import sys
from dataclasses import asdict
from pathlib import Path

import relate

from . import counter


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=counter.WORKING_DB, help="working .rl file")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("list", help="list kits")
    for name in ("check", "checkout"):
        commands.add_parser(name).add_argument("kit")
    commands.add_parser("return").add_argument("loan")
    hold = commands.add_parser("hold", help="add or replace a manual reservation")
    hold.add_argument("loan")
    hold.add_argument("items", nargs="+")
    approval = commands.add_parser("approval", help="add or replace an approval by ID")
    for field in ("id", "part", "host", "capability", "evidence", "summary"):
        approval.add_argument(f"--{field}", required=True)
    approval.add_argument("--adapter", default="")
    load = commands.add_parser("import", help="replace the catalog, including current holds")
    load.add_argument("input", type=Path)
    load.add_argument("--replace", action="store_true", required=True)
    stock = commands.add_parser("import-stock", help="append physical stock without changing approvals")
    stock.add_argument("input", type=Path)
    stock.add_argument("--format", choices=("stock", "snipe-it"), default="stock")
    stock.add_argument("--kit", default="", help="target kit for a Snipe-IT CSV")
    history = commands.add_parser("history", help="list recent audit events")
    history.add_argument("--item", default="", help="filter by asset ID")
    commands.add_parser("export", help="write catalog and current holds as JSON to stdout")
    web = commands.add_parser("serve", help="start the local-only counter page")
    web.add_argument("--port", type=int, default=8000)
    args = parser.parse_args(argv)
    try:
        path = args.db
        if args.command == "import":
            counter.import_catalog(path, json.loads(args.input.read_text(encoding="utf-8")))
            result = {"imported": str(args.input)}
        else:
            path = counter.working_db(path)
            if args.command == "serve":
                from .web import serve

                serve(path, args.port)
                return 0
            if args.command == "list":
                result = counter.kits(path)
            elif args.command == "check":
                decision = counter.check(path, args.kit)
                result = asdict(decision)
                result["contention"] = counter.contention(path, decision.route.items, args.kit) if decision.route else []
            elif args.command == "checkout":
                loan, decision = counter.reserve(path, args.kit)
                result = {"loan": loan, "reserved": decision.route.items}
            elif args.command == "return":
                counter.return_loan(path, args.loan)
                result = {"returned": args.loan}
            elif args.command == "hold":
                counter.save_hold(path, args.loan, args.items)
                result = {"held": args.loan}
            elif args.command == "approval":
                counter.save_approval(
                    path, args.id, args.part, args.host, args.capability,
                    args.adapter, args.evidence, args.summary,
                )
                result = {"approval": args.id}
            elif args.command == "import-stock":
                result = {"stock_rows": counter.import_stock(
                    path, args.input.read_text(encoding="utf-8"), args.format, args.kit,
                )}
            elif args.command == "history":
                result = counter.history(path, args.item)
            else:
                result = counter.export_catalog(path)
    except (ValueError, OSError, relate.Error) as exc:
        print(exc, file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
