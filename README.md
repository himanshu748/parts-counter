# Parts Counter

For the person at an equipment-lending desk who has to say yes or no before a
kit goes out. A bin of look-alike parts hides two mistakes: an adapter that was
never approved for that setup, and an approved adapter that another kit is
already holding. Parts Counter checks both in a Relate graph, suggests approved
substitutes when kits compete for the same stock, and reserves the whole kit or
nothing.

**[Open the zero-install browser desk](https://himanshu748.github.io/parts-counter/)** ·
[Watch the 1:55 demo](https://youtu.be/NPQqKiMxpqk) ·
[Relate hackathon entry](https://devpost.com/software/parts-counter) ·
[Judge proof and limits](PROOF.md)

## At a glance

- **What it does:** tells a lending-desk operator whether an equipment kit can
  go out right now, using only approved part combinations and physical items
  that are actually free, and reserves the whole combination or nothing.
- **Who it is for:** a single equipment-lending desk (the fixture is small
  media-digitization kits) where similar-looking parts and shared stock make
  "approved" and "available" easy to confuse.
- **How it uses Relate:**
  - *Embedded Python* (`relate-db==1.4.0`): the local desk and CLI open a
    single-file `.rl` store ([`fixtures/counter.rl`](fixtures/counter.rl),
    copied to `.local/counter.rl` on first run).
  - *Cypher*: route, approval and shared-stock decisions are Cypher queries in
    [`parts_counter/queries/`](parts_counter/queries).
  - *Transactions*: checkout re-checks the graph and writes every `HOLDS`
    relationship or none ([`parts_counter/counter.py`](parts_counter/counter.py)).
  - *WebAssembly* (`@relate/relate-wasm` 1.4.0): the zero-install browser desk
    runs the same decision Cypher in a worker ([`browser/worker.js`](browser/worker.js)).
- **Quickstart:** `git clone https://github.com/himanshu748/parts-counter.git && cd parts-counter && bash setup.sh serve`,
  then open http://127.0.0.1:8000. Details in [Start in one command](#start-in-one-command).
- **API keys:** none. No LLM, paid service, account or external API is used.
- **Demo:** [1:55 video](https://youtu.be/NPQqKiMxpqk) ·
  [live browser desk](https://himanshu748.github.io/parts-counter/).
- **Third-party tools:** Relate 1.4.0 (Python and WASM); Playwright Core for
  browser tests. AI tools: Devin assisted with research, implementation, tests
  and documentation (see [Originality, AI use, and license](#originality-ai-use-and-license)).
- **License:** [MIT](LICENSE).

## How it uses Relate

- **Mode: single file.** The Python desk opens one `.rl` file with embedded
  `relate-db` 1.4.0. The browser desk runs the same Cypher in Relate WASM 1.4.0
  and keeps its copy in browser-private storage (OPFS), or in memory when OPFS
  is unavailable.
- **Why this mode:** a lending desk needs one durable record it can copy, back
  up and hand to a judge. The decision, the `HOLDS` writes and the audit event
  for a checkout share one transaction in that file, so the inventory and its
  history cannot drift apart. A directory of notes would split that record,
  and an in-memory graph would lose every hold when the desk closes.
- **What the graph models:** kits, their host and required mode, the physical
  items they stock, each item's model, approval records that connect a capture
  model (and an optional adapter model) to a host and mode, and reservations
  that `HOLDS` items. Full shape in [What connects to what](#what-connects-to-what).
- **See the graph:** the browser desk's **Graph around this kit** panel draws
  the selected kit's neighbourhood from Relate rows, marks held items, and
  shows other kits that share an item. **Show the Cypher and rows** prints the
  [neighbourhood query](parts_counter/queries/neighborhood.cypher) and the
  [decision query](parts_counter/queries/approvals.cypher) with the rows Relate
  returned for that kit.

  ![The browser desk's graph panel for the kit whose adapter H-03 is held by a reservation](docs/browser-graph.png)

## Where the data lives

- [`fixtures/counter.rl`](fixtures/counter.rl): the checked-in single-file
  Relate store, readable with `relate.connect("fixtures/counter.rl", read_only=True)`.
  Its readable source is [`fixtures/catalog.json`](fixtures/catalog.json), and
  `.venv/bin/python -m parts_counter.seed .local/rebuilt.rl` rebuilds it.
- `.local/counter.rl`: the working copy the Python desk creates on first run.
  Your checkouts, returns and audit history persist here.
- Browser desk: OPFS store `parts-counter-v1` in your browser profile. Use
  **Export catalog** to keep a copy.

## Who it is for, and what is not known

The intended user is a single operator at an equipment-lending desk that lends
small media-digitization kits from shared stock. The project has not been
tried by a lending desk, and we have no user counts or field results. The
bundled approval records are synthetic and do not certify real hardware. In
the BIXI replay only the checkout and return times are real; the kits, stock
and approvals are simulated. What the code does show is the mechanism: a
kit is **Ready** only when an approval connects its exact host, mode and
capture model *and* every listed physical item is free.

For a one-minute judge walkthrough, open the [Week planner](https://himanshu748.github.io/parts-counter/#planner)
and click **Load judge
week**. Two bookings overlap on H-02. Relate finds H-04 as an available swap
for Annex under approval PC-A01, and the replay shows **0 with conflicts**
after that swap. Then click **Compare weekly allocations** to see the same
approach replay 100 real checkout windows against simulated stock and approvals:
**78 → 86 approvals**. [Method and limits](docs/BIXI_REPLAY.md).

Pick **Approved adapter**, reserve both items, then
follow **Annex digitization** under Shared-stock impact. Returning the shared
adapter makes Annex ready again without changing compatibility evidence.
Alternatively, while the shared adapter is held, import a stock CSV with
`kit_id,item_id,model_id` and `ANNEX,H-02B,HUB-3` on separate lines.
Annex selects the free unit; **Other approved stock combinations** still
shows the held unit and its approval evidence.

Use **Download current readiness receipt** before and after the checkout to
keep the decision for the selected kit: its current status, chosen approval
and citation, alternative combinations, and holders for reserved items in any
of those combinations. The receipt is a read-only snapshot, not a new
reservation, a catalog export, or
proof that any imported approval is valid.

The static demo runs Relate WASM 1.4.0 in a dedicated worker and uses the
same decision Cypher as the Python desk. Catalog JSON and stock CSV imports,
reservations, and returns stay in the browser's private storage (OPFS);
they are not uploaded. Use one tab per browser profile. Private storage can
be cleared by the browser; export any catalog you want to keep. The browser
demo does not replace the Python desk's audit history or approval editor.
Set an optional return date when reserving a kit in the browser. The active
list puts dated reservations first and marks a date before today as overdue.
An overdue kit still holds every item until **Return / release**. Catalog
exports preserve return dates; existing undated reservations remain valid.
Use **Preview return impact** on an active reservation to see which kits
would become ready if only that reservation were released. For example,
reserve **Approved adapter** and preview its return to see **Annex
digitization** regain an approved combination using the shared hub. The
preview uses current approvals and stock, keeps every reservation intact,
and does not count kits that already have a free approved route.
For a stock CSV, select **Check CSV / Import JSON** to see the bad CSV
records by row, or counts of new assets, new kit assignments, and already
present assignments. The browser does not apply valid rows from a bad file.
For a clean file, select **Apply stock CSV** to add the stock without
changing approvals or reservations.

To preview the static browser desk locally, use Node.js 22+, npm, and Python
3 from the repository root:

```sh
npm ci && npm run build
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

**Can this digitization kit go out with the parts on the shelf?** Parts Counter
checks the exact approved combination of capture device, host, mode, and
optional adapter. Then it checks whether every physical item in that combination
is available. Reserve the whole combination or leave the stock unchanged.

Built for a single equipment-lending desk and one non-safety-critical family:
small media digitization kits. It runs locally with Python and embedded Relate
1.4.0. There is no server database, model, account, or external API.

![Annex has an approved setup but cannot check out because another kit holds H-02](docs/counter-desktop.png)

[See the mobile desk after the adapter is returned](docs/counter-mobile.png).

## Start in one command

For the Python desk, with Git, Python 3.10+ (including `venv` and `pip`),
and Bash:

```sh
git clone https://github.com/himanshu748/parts-counter.git
cd parts-counter
bash setup.sh serve
```

Open **http://127.0.0.1:8000**. First setup downloads the pinned Relate wheel;
running the application needs no network beyond loopback. The first launch
copies the checked-in [Relate fixture](fixtures/counter.rl) to
`.local/counter.rl`, where your changes persist. Select **Approved adapter**
and click **Check readiness**: look for **Ready**, A-02, H-02, and approval
PC-A01. Stop with Ctrl+C. To reopen the installed desk without a package
installation step, run `.venv/bin/python -m parts_counter serve`.

| Fixture kit | Expected result | Evidence / exact stock |
| --- | --- | --- |
| Direct capture | Ready · direct fit | [PC-D01](fixtures/evidence.md#pc-d01); C-01 |
| Approved adapter | Ready · approved adapter fit | [PC-A01](fixtures/evidence.md#pc-a01); A-02 and H-02 |
| Adapter already reserved | Not ready | Same PC-A01 approval; H-03 already held |
| Compatibility unverified | Compatibility unknown | X-04 is stocked, but approval for the exact combination is absent |
| Annex digitization | Ready until another kit reserves H-02 | Shares H-02 with Approved adapter; no change to PC-A01 |

The bundled approvals are explicitly **synthetic**. They do not certify real
hardware. [Public inventory example](examples/public-inventory.json) shows how
to bring in a real scanner model without making up an approval; see
[source attribution](examples/SOURCES.md).

## Bring your own data

**In the Python desk:** expand **Import or export a catalog**. Download the current
JSON as a template, or paste your own validated-shape JSON. Confirm replacement
of the working catalog and its reservations. Invalid rows are reported by
section and 1-based row; validation errors leave the existing graph unchanged.
Under **Manage approvals and manual holds**, select an existing ID and open its
editor, or start a new record. Use the **Active reservations** list to return a
checkout or release a manual hold. Changes persist in the working `.rl`.
The counter also takes CSV: use **Add stock from CSV** and paste a stock sheet
or a Snipe-IT asset export excerpt. Existing holds and approvals are untouched.

**In the static browser desk:** expand **Import or export inventory** and
choose a JSON catalog or CSV stock sheet. Click **Check CSV / Import JSON**.
JSON replaces the catalog and reservations; CSV previews the changes and
requires **Apply stock CSV** before adding stock.

**Via CLI** (use `--db` before the command for a separate store):

```sh
.venv/bin/python -m parts_counter list
.venv/bin/python -m parts_counter check ADAPTER
.venv/bin/python -m parts_counter checkout ADAPTER
.venv/bin/python -m parts_counter return loan-ADAPTER
.venv/bin/python -m parts_counter hold desk-block H-02
.venv/bin/python -m parts_counter return desk-block
.venv/bin/python -m parts_counter import-stock examples/stock.csv
.venv/bin/python -m parts_counter import-stock examples/snipe-it.csv --format snipe-it --kit ANNEX
.venv/bin/python -m parts_counter history --item H-02
.venv/bin/python -m parts_counter --db .local/real.rl import examples/public-inventory.json --replace
.venv/bin/python -m parts_counter --db .local/real.rl check book-digitization
.venv/bin/python -m parts_counter --db .local/real.rl export > my-catalog.json
```

`approval --id ID --part CAPTURE_MODEL --host HOST_MODEL --capability MODE
--evidence REFERENCE --summary NOTE` creates or replaces an approval by ID;
add `--adapter MODEL` for an exact adapter route. Use an actual bench record
or manufacturer source for your local setup. `hold ID ITEM [ITEM ...]`
replaces a manual hold by ID. Move between inventories with `--db` rather than
overwriting an active catalog. Catalog import intentionally replaces the
entire current inventory and active reservations; export first if you need
a backup.

**CSV formats.** A [stock sheet](examples/stock.csv) maps
`kit_id,item_id,model_id` to existing kit and model IDs. A
[Snipe-IT-style export](examples/snipe-it.csv) uses the columns
`Asset Tag,Model,Status,Assigned To` (other columns are ignored) and one
target kit. A model name must exactly match one existing catalog model.
Only unassigned rows whose status is `Ready to Deploy` are accepted. This
is a snapshot import, not live synchronization; remove other rows before
importing. Invalid rows reject the whole batch. Reusing an inventory asset
ID links the same physical item to another kit; it never creates a
duplicate item or overwrites its model. No import invents compatibility
evidence. The included CSVs are synthetic.

### Plan a week in the browser

The browser's **Week planner** imports a separate schedule, with header
`reservation_id,kit_id,start_on,due_on,capture_id,adapter_id`. Use ISO dates
(`YYYY-MM-DD`); leave the adapter empty for a direct route. Import replaces
the existing plan, not active checkouts. Every route must match a stocked
Relate approval before any row is saved.
Import a CSV containing only that header to clear the schedule without
changing stock or active checkouts.

To try it, apply [the spare adapter stock CSV](examples/week-stock.csv), select
**2027-01-11** as the week start, and import [the example schedule](examples/week-example.csv).
The return day still counts as booked: the two workshops overlap on January
13 for `H-02`. The Annex can use `H-04` under approval `PC-A01`. Swaps are
suggestions for one reservation at a time and must be free for its entire
interval. Active holds are projected from today through their due date;
undated or overdue holds block from today until released. This does not reserve, return, or
substitute stock automatically. Catalog replacement and reset clear the plan;
stock CSV imports preserve it.

The planner also includes a reproducible checkout-time replay using adapted
public BIXI Montréal records. Across 100 real checkout windows in four weeks,
first-come allocation approves 78 requests and approval-aware swaps approve
86; 9 blocked requests are recovered, 1 first-come approval is displaced, for
a net gain of 8. Only the checkout and return times are real; kit assignments,
stock, conflicts and approvals are simulated. See [the replay evidence](docs/BIXI_REPLAY.md)
for the exact table, source, method and limits.

## What connects to what

```text
(Kit)-[:HAS_HOST]->(Model: role=host)
(Kit)-[:REQUIRES]->(Capability)
(Kit)-[:STOCKED_WITH]->(Item)-[:INSTANCE_OF]->(Model)
(Approval)-[:FOR_PART]->(Model: role=capture)
(Approval)-[:FOR_HOST]->(Model: role=host)
(Approval)-[:PROVIDES]->(Capability)
(Approval)-[:NEEDS_ADAPTER]->(Model: role=adapter)  [adapter approvals only]
(Reservation)-[:HOLDS]->(Item)
(Reservation)-[:FOR_KIT]->(Kit)                   [checkout only]
(CounterEvent)-[:TOUCHED]->(AuditedAsset)          [when a physical asset is involved]
```

| Node | JSON properties |
| --- | --- |
| `Kit` | `id`, `name` |
| `Model` | `id`, `name`, `role`: `host`, `capture`, or `adapter` |
| `Capability` | `id`, `name` |
| `Item` | `id` (physical asset ID, not a model ID) |
| `Approval` | `id`, `route` (`direct` or `adapter`), `evidence`, `summary` |
| `Reservation` | `id` |
| `CounterEvent` | `seq`, UTC `time`, `action`, `subject`, `detail` |
| `AuditedAsset` | `id` (stable historical asset ID) |

Use the labels as top-level arrays in JSON; `Kit` must be present. In `links`,
each relationship name maps to `[sourceId, targetId]` pairs. IDs must be
unique within each label. Each kit has one host and required mode; each item
has one model. Multiple kits can point to the **same item** when stock is
shared. Each approval describes one exact part, host, and mode; an adapter
approval must name one adapter. A physical item can be held by only one
reservation. See [the source catalog](fixtures/catalog.json) for a complete
example. When importing, a new evidence reference is a citation supplied by
the operator, not an automatic verification.

Relate matches the stock-to-model, host, mode, and approval relationships in
Cypher. Model similarity and connector labels are not substitutes for those
links. Available routes win over blocked routes, then direct over adapter,
with stable ID-based tie-breaking. A missing matching approval is
**unknown**, not incompatible. A matching approved combination with a missing
or held physical component is **not ready**. Checkout re-evaluates availability
and creates all `HOLDS` edges inside one Relate transaction. Returning a
checkout removes the corresponding holds atomically. The host is checkout
context, not an inventoried item in this MVP.

The desk shows who else stocks the same physical asset, any other approved
configurations, and an audit trail filtered by asset ID. Checkout, return,
manual holds, approval edits and imports write their event in the same
transaction as their changes. History stays in the working `.rl` after a
catalog replacement. JSON export carries current catalog and reservations,
not history; back up the closed `.rl` to keep both.

## Two-minute demo

1. **0:00–0:20:** Check **Direct capture**. Identify the physical item and
   show the approval citation.
2. **0:20–0:48:** Open **Approved adapter**. Point out A-02, H-02, and
   PC-A01. Reserve both and open **Annex digitization** from Shared-stock impact.
3. **0:48–1:20:** Annex has the same approval but cannot use H-02.
   Return `loan-ADAPTER`. Annex becomes ready without changing the approval.
   Filter history by H-02 to show the checkout and return.
4. **1:20–1:42:** Return the checkout. Select **Compatibility unverified**:
   available stock alone cannot imply compatibility.
5. **1:42–2:00:** Show **Import or export a catalog**, the committed
   `.rl`, and the test command. No model made the decision.

## Inspect and test

```sh
.venv/bin/python -m unittest discover -s tests -v
.venv/bin/python -m parts_counter.seed .local/rebuilt.rl
```

For the browser desk, run `npm ci`, then `npm test` and `npm run build && npm run test:browser`.
The latter uses installed Google Chrome; set `CHROME_PATH` if Chrome is not
installed in its standard location.

To inspect the original fixture without a working copy, open
`fixtures/counter.rl` with `relate.connect("fixtures/counter.rl", read_only=True)`
and run `MATCH (a)-[r]->(b) RETURN a.id, type(r), b.id`. The tests check
expected answers independently, reopen persisted stores, inject a failure
after the first checkout write to verify rollback, and use a second dataset
in which two kits compete for one shared adapter.

This is an offline single-operator tool, not a hosted service. Relate holds
the graph in memory, and its single-file store needs exclusive access; do not
run simultaneous writes or share the working bundle between desks.

## Originality, AI use, and license

Parts Counter was started as a separate new project for the Relate by Neo4j
Hackathon. Devin was used to research the design and assist with
implementation, tests, and documentation. Relate 1.4.0 is the third-party
graph engine. The application uses no AI at runtime.

[MIT license](LICENSE) for the Parts Counter project; source attribution for
the public inventory example is in [examples/SOURCES.md](examples/SOURCES.md).
