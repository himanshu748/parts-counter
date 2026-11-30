# Parts Counter

**Can this digitization kit go out with the parts on the shelf?** Parts Counter
checks the exact approved combination of capture device, host, mode, and
optional adapter. Then it checks whether every physical item in that combination
is available. Reserve the whole combination or leave the stock unchanged.

Built for a single equipment-lending desk and one non-safety-critical family:
small media digitization kits. It runs locally with Python and embedded Relate
1.4.0. There is no server database, model, account, or external API.

## Start in one command

From a clone, with Python 3.10+ (including `venv` and `pip`) and Bash:

```sh
bash setup.sh serve
```

Open **http://127.0.0.1:8000**. First setup downloads the pinned Relate wheel;
running the application needs no network beyond loopback. The first launch
copies the checked-in [Relate fixture](fixtures/counter.rl) to
`.local/counter.rl`, where your changes persist. Select a kit and click
**Check readiness**.

| Fixture kit | Expected result | Evidence / exact stock |
| --- | --- | --- |
| Direct capture | Ready · direct fit | [PC-D01](fixtures/evidence.md#pc-d01); C-01 |
| Approved adapter | Ready · approved adapter fit | [PC-A01](fixtures/evidence.md#pc-a01); A-02 and H-02 |
| Adapter already reserved | Not ready | Same PC-A01 approval; H-03 already held |
| Compatibility unverified | Compatibility unknown | X-04 is stocked, but approval for the exact combination is absent |

The bundled approvals are explicitly **synthetic**. They do not certify real
hardware. [Public inventory example](examples/public-inventory.json) shows how
to bring in a real scanner model without making up an approval; see
[source attribution](examples/SOURCES.md).

## Bring your own data

**In the browser:** expand **Import or export a catalog**. Download the current
JSON as a template, or paste your own validated-shape JSON. Confirm replacement
of the working catalog and its reservations. Invalid rows are reported by
section and 1-based row; validation errors leave the existing graph unchanged.
Under **Manage approvals and manual holds**, select an existing ID and open its
editor, or start a new record. Use the **Active reservations** list to return a
checkout or release a manual hold. Changes persist in the working `.rl`.

**Via CLI** (use `--db` before the command for a separate store):

```sh
.venv/bin/python -m parts_counter list
.venv/bin/python -m parts_counter check ADAPTER
.venv/bin/python -m parts_counter checkout ADAPTER
.venv/bin/python -m parts_counter return loan-ADAPTER
.venv/bin/python -m parts_counter hold desk-block H-02
.venv/bin/python -m parts_counter return desk-block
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
entire graph; export first if you need a backup.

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
```

| Node | JSON properties |
| --- | --- |
| `Kit` | `id`, `name` |
| `Model` | `id`, `name`, `role`: `host`, `capture`, or `adapter` |
| `Capability` | `id`, `name` |
| `Item` | `id` (physical asset ID, not a model ID) |
| `Approval` | `id`, `route` (`direct` or `adapter`), `evidence`, `summary` |
| `Reservation` | `id` |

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

## Two-minute demo

1. **0:00–0:20:** Check **Direct capture**. Identify the physical item and
   show the approval citation.
2. **0:20–0:48:** Open **Approved adapter**. Point out A-02, H-02, and
   PC-A01. This exact combination is approved.
3. **0:48–1:20:** Open **Adapter already reserved**. Same approval, different
   stock. H-03 is held, so the kit is not ready. Release `existing-loan` on
   the selected kit. With only the hold removed, it becomes ready. Reserve
   the kit and show that both A-03 and H-03 appear on one checkout.
4. **1:20–1:42:** Return the checkout. Select **Compatibility unverified**:
   available stock alone cannot imply compatibility.
5. **1:42–2:00:** Show **Import or export a catalog**, the committed
   `.rl`, and the test command. No model made the decision.

## Inspect and test

```sh
.venv/bin/python -m unittest discover -s tests -v
.venv/bin/python -m parts_counter.seed .local/rebuilt.rl
```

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
