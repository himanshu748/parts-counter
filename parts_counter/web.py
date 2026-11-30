"""Single-process, loopback-only HTTP interface for the counter."""

import hmac
import json
import secrets
from functools import partial
from html import escape
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit

import relate

from . import counter
from .seed import ROOT

MAX_FORM = 4 * 1024 * 1024


def form(action, token, controls, button):
    return (
        f'<form method="post" action="/{action}"><input type="hidden" name="token" value="{token}">'
        f'{controls}<button>{button}</button></form>'
    )


def hidden(name, value):
    return f'<input type="hidden" name="{name}" value="{escape(value)}">'


def options(rows, chosen="", empty=None):
    result = [f'<option value="">{escape(empty)}</option>'] if empty else []
    for value, label in rows:
        selected = " selected" if value == chosen else ""
        result.append(f'<option value="{escape(value)}"{selected}>{escape(label)}</option>')
    return "".join(result)


def fields_for_approval(data, selected):
    links = data["links"]
    found = next((a for a in data["Approval"] if a["id"] == selected), {})

    def target(edge):
        return next((b for a, b in links[edge] if a == selected), "")

    def models(role):
        return [(m["id"], f'{m["name"]} · {m["id"]}') for m in data["Model"] if m["role"] == role]

    def field(key, label, rows, edge, empty=None):
        choices = options(rows, target(edge), empty)
        required = "" if empty else " required"
        return f'<label>{label}<select name="{key}"{required}>{choices}</select></label>'

    approval = escape(found.get("id", ""))
    evidence = escape(found.get("evidence", ""))
    summary = escape(found.get("summary", ""))
    return (
        f'<label>Approval ID<input name="id" value="{approval}" required></label>'
        + field("part", "Capture model", models("capture"), "FOR_PART")
        + field("host", "Host model", models("host"), "FOR_HOST")
        + field("capability", "Mode", [(c["id"], c["name"]) for c in data["Capability"]], "PROVIDES")
        + field("adapter", "Adapter model", models("adapter"), "NEEDS_ADAPTER", "None · direct fit")
        + f'<label>Evidence reference<input name="evidence" value="{evidence}" required></label>'
        + f'<label>Scope of approval<input name="summary" value="{summary}" required></label>'
    )


def render(path, token, query, message="", error=False, submitted=""):
    def selected(name):
        return query.get(name, [""])[0]

    data = counter.export_catalog(path)
    kits = sorted(data["Kit"], key=lambda row: row["name"])
    kit = selected("kit") or (kits[0]["id"] if kits else "")
    active = next((entry for entry in kits if entry["id"] == kit), None)
    kit_picker = options([(k["id"], k["name"]) for k in kits], kit)
    picker = (
        f'<form method="get"><label>Choose a kit<select name="kit">{kit_picker}</select></label>'
        '<button>Check readiness</button></form>'
    ) if kits else "<p>No kits yet. Import a catalog below.</p>"
    result = ""
    if active:
        decision = counter.check(path, kit)
        labels = {"ready": "Ready", "not-ready": "Not ready", "unknown": "Compatibility unknown"}
        result = (
            f'<div class="decision {decision.status}"><span class="badge">{labels[decision.status]}</span>'
            f'<h2>{escape(decision.name)}</h2>'
        )
        route = decision.route
        if decision.note:
            result += f'<p>{escape(decision.note)}</p>'
        if route:
            path_text = f'{route.part} ({route.capture})'
            if route.kind == "adapter":
                path_text += f' → {route.adapter_name} ({route.adapter or "not stocked"})'
            fit = "Direct fit" if route.kind == "direct" else "Approved adapter fit"
            result += (
                f'<h3>{fit}</h3><p class="path">{escape(path_text)}</p>'
                f'<p>{escape(route.summary)}<br>Evidence: <code>{escape(route.evidence)}</code></p>'
            )
            if route.evidence.startswith("fixtures/evidence.md#"):
                result += '<p><a href="/fixture-evidence">Read the synthetic approval records</a></p>'
            result += "".join(f'<p class="blocker">{escape(reason)}</p>' for reason in route.unavailable)
        elif not decision.note:
            result += "<p>No approval matches the stocked capture part, host and required mode.</p>"
        if decision.status == "ready":
            result += form("checkout", token, hidden("kit", kit), "Reserve all listed items")
        result += "</div>"

    holds = []
    for row in data["Reservation"]:
        loan = row["id"]
        items = ", ".join(b for a, b in data["links"]["HOLDS"] if a == loan)
        kind = "Checkout" if any(a == loan for a, _ in data["links"]["FOR_KIT"]) else "Manual hold"
        release = form("return", token, hidden("loan", loan) + hidden("kit", kit), "Return / release")
        holds.append(f'<li><strong>{escape(loan)}</strong> · {kind}: {escape(items)}{release}</li>')
    held_forms = "".join(holds) or "<li>No active reservations.</li>"
    manual = [
        r["id"] for r in data["Reservation"] if not any(a == r["id"] for a, _ in data["links"]["FOR_KIT"])
    ]

    def editor_selector(key, rows, label):
        controls = hidden("kit", kit) + f'<label>{label}<select name="{key}">{options(rows, selected(key), "New")}</select></label>'
        return f'<form method="get">{controls}<button>Open editor</button></form>'

    approval_picker = editor_selector("approval", [(a["id"], a["id"]) for a in data["Approval"]], "Approval to edit")
    approval_form = form("approval", token, hidden("kit", kit) + fields_for_approval(data, selected("approval")), "Save approval")
    hold_picker = editor_selector("hold", [(r, r) for r in manual], "Manual hold to edit")
    current_items = {b for a, b in data["links"]["HOLDS"] if a == selected("hold")}
    items = "".join(
        f'<label class="tick"><input type="checkbox" name="item" value="{escape(row["id"])}"'
        f'{" checked" if row["id"] in current_items else ""}> {escape(row["id"])}</label>'
        for row in data["Item"]
    )
    hold_id = escape(selected("hold"))
    hold_form = form(
        "hold", token,
        hidden("kit", kit) + f'<label>Hold ID<input name="loan" value="{hold_id}" required></label>{items}',
        "Save hold",
    )
    import_form = form(
        "import", token,
        '<label>Catalog JSON<textarea name="catalog" rows="9" required>'
        f'{escape(submitted)}</textarea></label>'
        '<label class="tick"><input type="checkbox" name="replace" value="yes" required> '
        'Replace the current catalog and all reservations</label>',
        "Validate and import",
    )
    notice = (
        f'<p role="status" class="notice{" error" if error else ""}">{escape(message)}</p>' if message else ""
    )
    manage_open = " open" if any(selected(k) for k in ("hold", "approval")) else ""
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Parts Counter</title><link rel="stylesheet" href="/style.css"></head>
<body><main><header><span>OFFLINE EQUIPMENT LENDING</span><h1>Parts Counter</h1>
<p>Check the approved setup and the exact stock before a kit goes out.</p>
<small>Working store: {escape(path.name)} · Relate {escape(relate.__version__)}</small></header>
{notice}<section aria-label="Kit readiness">{picker}{result}</section>
<section><h2>Active reservations</h2><ul>{held_forms}</ul></section>
<details{manage_open}><summary>Manage approvals and manual holds</summary><article><h3>Approvals</h3>
{approval_picker}{approval_form}</article><article><h3>Manual holds</h3>{hold_picker}{hold_form}</article></details>
<details{" open" if submitted else ""}><summary>Import or export a catalog</summary><article>
<p><a href="/export" download="catalog.json">Download current catalog JSON</a></p>
<p>Paste JSON in the same format as the export. A failed import leaves the current graph unchanged.</p>
{import_form}</article></details></main></body></html>"""


class Handler(BaseHTTPRequestHandler):
    def __init__(self, *args, path, token, **kwargs):
        self.store = path
        self.token = token
        super().__init__(*args, **kwargs)

    def log_message(self, format, *args):
        pass

    def allowed_host(self):
        host = self.headers.get("Host", "")
        port = self.server.server_port
        return host in {f"127.0.0.1:{port}", f"localhost:{port}"} or (
            port == 80 and host in {"127.0.0.1", "localhost"}
        )

    def send_text(self, body, status=200, content_type="text/html", headers=()):
        encoded = body.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", f"{content_type}; charset=utf-8")
        self.send_header("Content-Length", str(len(encoded)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'")
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(encoded)

    def do_GET(self):
        if not self.allowed_host():
            return self.send_error(403)
        url = urlsplit(self.path)
        try:
            if url.path == "/":
                query = parse_qs(url.query)
                messages = {
                    "checkout": "Reserved all required items.",
                    "return": "Reservation released.",
                    "hold": "Manual hold saved.",
                    "approval": "Approval saved.",
                    "import": "Imported catalog and reservations.",
                }
                self.send_text(render(self.store, self.token, query, messages.get(query.get("done", [""])[0], "")))
            elif url.path == "/style.css":
                css = (ROOT / "parts_counter" / "style.css").read_text(encoding="utf-8")
                self.send_text(css, content_type="text/css")
            elif url.path == "/export":
                data = json.dumps(counter.export_catalog(self.store), indent=2, ensure_ascii=False)
                self.send_text(data, content_type="application/json",
                               headers=(("Content-Disposition", 'attachment; filename="catalog.json"'),))
            elif url.path == "/fixture-evidence":
                self.send_text((ROOT / "fixtures" / "evidence.md").read_text(encoding="utf-8"),
                               content_type="text/plain")
            else:
                self.send_error(404)
        except relate.Error as exc:
            self.send_text(f"Store unavailable: {exc}", status=409, content_type="text/plain")

    def do_POST(self):
        if not self.allowed_host():
            return self.send_error(403)
        if self.headers.get_content_type() != "application/x-www-form-urlencoded":
            return self.send_error(415)
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self.send_error(400)
        if not 0 < size <= MAX_FORM:
            return self.send_error(413)
        try:
            values = parse_qs(self.rfile.read(size).decode("utf-8"), keep_blank_values=True, max_num_fields=2500)
        except ValueError:
            return self.send_error(400)

        def value(key):
            return values.get(key, [""])[0]

        if not hmac.compare_digest(value("token").encode(), self.token.encode()):
            return self.send_error(403)
        kit = value("kit")
        query = {"kit": [kit]}
        submitted = ""
        try:
            if self.path == "/checkout":
                counter.reserve(self.store, kit)
            elif self.path == "/return":
                counter.return_loan(self.store, value("loan"))
            elif self.path == "/hold":
                query["hold"] = [value("loan")]
                counter.save_hold(self.store, value("loan"), values.get("item", []))
            elif self.path == "/approval":
                query["approval"] = [value("id")]
                counter.save_approval(
                    self.store, *(value(f) for f in ("id", "part", "host", "capability", "adapter", "evidence", "summary")),
                )
            elif self.path == "/import":
                submitted = value("catalog")
                if value("replace") != "yes":
                    raise ValueError("Confirm replacement before importing.")
                counter.import_catalog(self.store, json.loads(submitted))
            else:
                return self.send_error(404)
        except (ValueError, relate.Error) as exc:
            try:
                return self.send_text(render(self.store, self.token, query, str(exc), True, submitted), 400)
            except relate.Error:
                return self.send_text(str(exc), 409, "text/plain")
        destination = {key: selected[0] for key, selected in query.items() if selected[0]}
        destination["done"] = self.path[1:]
        self.send_text("", 303, headers=(("Location", "/?" + urlencode(destination)),))


def make_server(path, port=8000):
    handler = partial(Handler, path=path, token=secrets.token_urlsafe(32))
    return HTTPServer(("127.0.0.1", port), handler)


def serve(path, port=8000):
    with make_server(path, port) as server:
        print(f"Parts Counter: http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
