# Devpost draft — Parts Counter

**Tagline:** Know which digitization kits can actually go out, and why, even
when the lending desk is offline.

**Project:** https://github.com/himanshu748/parts-counter

## Inspiration

A bin of similarly labeled parts does not tell a lending desk which specific
combination works. An approved adapter on a spreadsheet can also be physically
unavailable. We wanted a fast answer that makes both distinctions visible.

## What it does

Pick a kit and see its strongest available configuration, the actual asset
IDs, and the evidence for the exact mode. If an approved adapter is already
reserved, the screen says **Not ready**. If the graph has no matching evidence,
it says **Compatibility unknown**. Staff can import/export JSON, edit approval
records and holds, and check out and return items offline. CSV and Snipe-IT
export imports add physical stock without adding approvals. See downstream
shared-stock dependencies before checkout and filter the durable desk
history by physical asset.

## What Relate does

Embedded Relate matches host, mode, model, approval and physical stock in
Cypher. One `HOLDS` relationship determines the availability of an adapter
without changing its catalog description or the compatibility approval. A
Relate transaction checks the current graph and writes every checkout hold or
none. The repository ships a single-file `.rl` fixture and its readable source.

## Challenges and scope

An absent approval is not a negative bench test. An approved model is not a
free physical item. The MVP automates neither compatibility verification nor
inventory discovery. It runs one operator at a time and starts with one
small, non-safety-critical equipment family.

## Try it

Clone the repository, run `bash setup.sh serve`, and open
`http://127.0.0.1:8000`. Follow the [two-minute demo](VIDEO.md) or run
`.venv/bin/python -m unittest discover -s tests -v`.

## Disclosure

The original project was started for the Relate hackathon. Devin was used for
research, implementation, tests and documentation; there is no runtime AI.
Relate 1.4.0 is embedded. The bundled approval records are synthetic; the
public inventory example has [separate source attribution](../examples/SOURCES.md).

**Demo video:** Not yet recorded or uploaded.
