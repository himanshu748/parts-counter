import tempfile
import unittest
from pathlib import Path

from parts_counter import catalog, counter


class ReservationDateTests(unittest.TestCase):
    def test_browser_return_date_is_preserved_in_catalog_validation(self):
        data = alternate_catalog()
        data["Reservation"] = [{"id": "browser-loan", "due_on": "2028-02-29"}]
        data["links"]["HOLDS"] = [["browser-loan", "shared-hub"]]
        self.assertEqual(catalog.validate(data)["Reservation"], data["Reservation"])
        data["Reservation"][0]["due_on"] = "2026-02-29"
        with self.assertRaisesRegex(catalog.CatalogError, "due_on"):
            catalog.validate(data)


def alternate_catalog():
    return {
        "Kit": [{"id": "desk-west", "name": "West Desk"}, {"id": "travel", "name": "Travel Desk"}],
        "Capability": [{"id": "LIVE", "name": "Live capture"}, {"id": "PREVIEW", "name": "Preview"}],
        "Model": [
            {"id": "laptop-x", "name": "Alternate notebook", "role": "host"},
            {"id": "capture-x", "name": "Alternate capture bridge", "role": "capture"},
            {"id": "adapter-x", "name": "Alternate data hub", "role": "adapter"},
        ],
        "Item": [{"id": ident} for ident in ("unit-west", "unit-travel", "shared-hub")],
        "Approval": [
            {
                "id": "preview-approval", "route": "direct",
                "evidence": "urn:parts-counter-test:preview", "summary": "Fixture: preview mode only.",
            },
            {
                "id": "live-approval", "route": "adapter",
                "evidence": "urn:parts-counter-test:live", "summary": "Fixture: live mode via hub.",
            },
        ],
        "links": {
            "HAS_HOST": [["desk-west", "laptop-x"], ["travel", "laptop-x"]],
            "REQUIRES": [["desk-west", "LIVE"], ["travel", "LIVE"]],
            "STOCKED_WITH": [
                ["desk-west", "unit-west"], ["desk-west", "shared-hub"],
                ["travel", "unit-travel"], ["travel", "shared-hub"],
            ],
            "INSTANCE_OF": [
                ["unit-west", "capture-x"], ["unit-travel", "capture-x"],
                ["shared-hub", "adapter-x"],
            ],
            "FOR_PART": [["preview-approval", "capture-x"], ["live-approval", "capture-x"]],
            "FOR_HOST": [["preview-approval", "laptop-x"], ["live-approval", "laptop-x"]],
            "PROVIDES": [["preview-approval", "PREVIEW"], ["live-approval", "LIVE"]],
            "NEEDS_ADAPTER": [["live-approval", "adapter-x"]],
        },
    }


class CatalogTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "store.rl"
        counter.import_catalog(self.path, alternate_catalog())

    def test_import_replaces_sample_and_shared_adapter_changes_other_kit(self):
        self.assertEqual([row["id"] for row in counter.kits(self.path)], ["travel", "desk-west"])
        before = counter.check(self.path, "desk-west")
        self.assertEqual(before.route.approval, "live-approval")
        self.assertEqual(before.route.items, ("unit-west", "shared-hub"))
        loan, _ = counter.reserve(self.path, "travel")
        checked = counter.check(self.path, "desk-west")
        self.assertEqual(checked.status, "not-ready")
        self.assertEqual(checked.route.unavailable, ("shared-hub is reserved",))
        counter.return_loan(self.path, loan)
        self.assertEqual(counter.check(self.path, "desk-west"), before)

    def test_live_approval_edit_affects_check_and_round_trips(self):
        counter.save_approval(
            self.path, "live-approval", "capture-x", "laptop-x", "LIVE", "",
            "urn:parts-counter-test:new", "Direct mode now bench approved.",
        )
        edited = counter.check(self.path, "travel")
        self.assertEqual(edited.route.items, ("unit-travel",))
        self.assertEqual(edited.route.evidence, "urn:parts-counter-test:new")
        restored = self.path.with_name("restored.rl")
        counter.import_catalog(restored, counter.export_catalog(self.path))
        self.assertEqual(counter.check(restored, "travel"), edited)

    def test_live_manual_hold_edit_and_return(self):
        counter.save_hold(self.path, "workshop", ["shared-hub"])
        self.assertEqual(counter.check(self.path, "travel").status, "not-ready")
        with self.assertRaisesRegex(catalog.CatalogError, "already held"):
            counter.save_hold(self.path, "another", ["shared-hub"])
        counter.save_hold(self.path, "workshop", ["unit-west"])
        self.assertEqual(counter.check(self.path, "travel").status, "ready")
        self.assertEqual(counter.check(self.path, "desk-west").status, "not-ready")
        counter.return_loan(self.path, "workshop")
        self.assertEqual(counter.check(self.path, "desk-west").status, "ready")

    def test_import_collects_row_errors_and_preserves_existing_graph(self):
        before = counter.export_catalog(self.path)
        broken = alternate_catalog()
        broken["Model"][2]["role"] = "dock"
        broken["links"]["STOCKED_WITH"].append(["missing-kit", "missing-item"])
        broken["links"]["FOR_HOST"] = []
        with self.assertRaises(catalog.CatalogError) as invalid:
            counter.import_catalog(self.path, broken)
        self.assertIn("Model[3].role: expected host, capture, or adapter.", invalid.exception.errors)
        self.assertIn("links.STOCKED_WITH[5]: unknown Item 'missing-item'.", invalid.exception.errors)
        self.assertIn("Approval[2]: expected 1 FOR_HOST link(s), found 0.", invalid.exception.errors)
        self.assertEqual(counter.export_catalog(self.path), before)

    def test_editing_imported_manual_hold_preserves_return_date(self):
        data = alternate_catalog()
        data["Reservation"] = [{"id": "workshop", "due_on": "2028-02-29"}]
        data["links"]["HOLDS"] = [["workshop", "shared-hub"]]
        counter.import_catalog(self.path, data)

        counter.save_hold(self.path, "workshop", ["unit-west"])
        exported = counter.export_catalog(self.path)
        self.assertEqual(exported["Reservation"], data["Reservation"])
        self.assertEqual(exported["links"]["HOLDS"], [["workshop", "unit-west"]])

        counter.save_hold(self.path, "workshop", ["unit-west"], due_on="2028-03-01")
        self.assertEqual(counter.export_catalog(self.path)["Reservation"],
                         [{"id": "workshop", "due_on": "2028-03-01"}])
        counter.save_hold(self.path, "workshop", ["unit-west"], due_on=None)
        self.assertEqual(counter.export_catalog(self.path)["Reservation"], [{"id": "workshop"}])
