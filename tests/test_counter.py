import hashlib
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import relate

from parts_counter import counter
from parts_counter.seed import FIXTURE, ROOT, build


class CounterTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = counter.working_db(Path(folder.name) / "test.rl")

    def holdings(self):
        with closing(relate.connect(str(self.path), read_only=True)) as db:
            rows = db.execute(
                "MATCH (r:Reservation)-[:HOLDS]->(i:Item) "
                "RETURN r.id AS loan, i.id AS item ORDER BY r.id, i.id"
            )
            return [(row["loan"], row["item"]) for row in rows]

    def test_four_outcomes_in_committed_fixture(self):
        expected = {
            "DIRECT": ("ready", "direct", ("C-01",), "PC-D01", ()),
            "ADAPTER": ("ready", "adapter", ("A-02", "H-02"), "PC-A01", ()),
            "HELD": (
                "not-ready", "adapter", ("A-03", "H-03"), "PC-A01", ("H-03 is reserved",),
            ),
            "UNKNOWN": ("unknown", None, (), None, ()),
            "ANNEX": ("ready", "adapter", ("A-05", "H-02"), "PC-A01", ()),
        }
        self.assertEqual({kit["id"] for kit in counter.kits(self.path)}, set(expected))
        for kit, target in expected.items():
            with self.subTest(kit=kit):
                decision = counter.check(self.path, kit)
                route = decision.route
                observed = (
                    decision.status, route.kind, route.items, route.approval, route.unavailable,
                ) if route else (decision.status, None, (), None, ())
                self.assertEqual(observed, target)
                if route:
                    filename, anchor = route.evidence.split("#")
                    self.assertIn(f"## {anchor.upper()}", (ROOT / filename).read_text())

    def test_reservation_commits_every_physical_item_and_rechecks(self):
        digest = hashlib.sha256(FIXTURE.read_bytes()).hexdigest()
        loan, result = counter.reserve(self.path, "ADAPTER")
        self.assertEqual(loan, "loan-ADAPTER")
        self.assertEqual(result.route.items, ("A-02", "H-02"))
        self.assertEqual(
            self.holdings(),
            [("existing-loan", "H-03"), ("loan-ADAPTER", "A-02"), ("loan-ADAPTER", "H-02")],
        )
        self.assertEqual(counter.check(self.path, "ADAPTER").status, "not-ready")
        with self.assertRaises(counter.NotReady):
            counter.reserve(self.path, "ADAPTER")
        self.assertEqual(hashlib.sha256(FIXTURE.read_bytes()).hexdigest(), digest)

    def test_unavailable_and_unknown_change_nothing(self):
        for kit in ("HELD", "UNKNOWN"):
            with self.subTest(kit=kit), self.assertRaises(counter.NotReady):
                counter.reserve(self.path, kit)
        self.assertEqual(self.holdings(), [("existing-loan", "H-03")])

    def test_second_write_failure_rolls_back_first_hold_and_loan(self):
        actual_hold = counter._hold
        observed_in_transaction = []

        def fail_second(db, loan, item):
            if item == "H-02":
                rows = db.execute(
                    "MATCH (:Reservation {id: $loan})-[:HOLDS]->(i:Item) RETURN i.id AS id",
                    {"loan": loan},
                )
                observed_in_transaction.extend(row["id"] for row in rows)
                raise counter.NotReady("Injected second-item failure")
            actual_hold(db, loan, item)

        with patch.object(counter, "_hold", side_effect=fail_second):
            with self.assertRaisesRegex(counter.NotReady, "second-item failure"):
                counter.reserve(self.path, "ADAPTER")
        self.assertEqual(observed_in_transaction, ["A-02"])
        self.assertEqual(self.holdings(), [("existing-loan", "H-03")])
        with closing(relate.connect(str(self.path), read_only=True)) as db:
            row = db.execute("MATCH (r:Reservation) RETURN count(r) AS n").single()
            self.assertEqual(row["n"], 1)
        self.assertEqual(counter.check(self.path, "ADAPTER").status, "ready")
        self.assertEqual(counter.history(self.path), [])

    def test_checkout_exposes_shared_asset_and_persisted_audit_trail(self):
        route = counter.check(self.path, "ADAPTER").route
        self.assertEqual(
            counter.contention(self.path, route.items, "ADAPTER"),
            [{"item": "H-02", "kit": "ANNEX", "name": "05 · Annex digitization", "held_by": None}],
        )
        loan, _ = counter.reserve(self.path, "ADAPTER")
        self.assertEqual(counter.check(self.path, "ANNEX").status, "not-ready")
        self.assertEqual(counter.contention(self.path, route.items, "ADAPTER")[0]["held_by"], loan)
        counter.return_loan(self.path, loan)
        self.assertEqual(counter.check(self.path, "ANNEX").status, "ready")
        events = counter.history(self.path, "H-02")
        self.assertEqual([e["action"] for e in events], ["Return / release", "Checkout"])
        self.assertEqual(set(events[1]["items"]), {"A-02", "H-02"})
        self.assertIn("PC-A01", events[1]["detail"])
        self.assertEqual(counter.history(self.path, "H-03"), [])
        counter.import_catalog(self.path, {"Kit": []})
        self.assertEqual(len(counter.history(self.path, "H-02")), 2)

    def test_missing_adapter_edge_is_not_a_direct_approval(self):
        with closing(relate.connect(str(self.path))) as db:
            db.execute("MATCH (:Approval {id: 'PC-A01'})-[r:NEEDS_ADAPTER]->() DELETE r")
        self.assertEqual(counter.check(self.path, "ADAPTER").status, "unknown")

    def test_graph_rebuild_preserves_observed_outcomes(self):
        another = self.path.with_name("rebuilt.rl")
        build(another)
        for kit in ("DIRECT", "ADAPTER", "HELD", "UNKNOWN"):
            self.assertEqual(counter.check(another, kit), counter.check(self.path, kit))

    def test_committed_snapshot_cannot_be_used_for_reservations(self):
        with self.assertRaisesRegex(ValueError, "working copy"):
            counter.reserve(FIXTURE, "DIRECT")
