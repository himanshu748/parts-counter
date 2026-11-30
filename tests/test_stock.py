import tempfile
import unittest
from pathlib import Path

from parts_counter import catalog, counter
from parts_counter.seed import ROOT


class StockTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = counter.working_db(Path(folder.name) / "stock.rl")

    def test_native_csv_adds_a_real_alternative_without_changing_approval(self):
        counter.reserve(self.path, "ADAPTER")
        text = (ROOT / "examples" / "stock.csv").read_text()
        self.assertEqual(counter.import_stock(self.path, text), 1)
        decision = counter.check(self.path, "ANNEX")
        self.assertEqual(decision.status, "ready")
        self.assertEqual(decision.route.items, ("A-05", "H-ANNEX"))
        self.assertEqual(decision.route.approval, "PC-A01")
        self.assertEqual(decision.alternatives[0].unavailable, ("H-02 is reserved",))
        self.assertEqual(counter.history(self.path, "H-ANNEX")[0]["action"], "Stock import")

    def test_snipe_csv_validates_each_row_and_imports_no_partial_stock(self):
        text = (ROOT / "examples" / "snipe-it.csv").read_text()
        invalid = text + "H-bad,Bad import,USB-C data hub,Ready to Deploy,Assigned User\n"
        before = counter.export_catalog(self.path)
        with self.assertRaisesRegex(catalog.CatalogError, "CSV line 3: only unassigned"):
            counter.import_stock(self.path, invalid, "snipe-it", "ANNEX")
        self.assertEqual(counter.export_catalog(self.path), before)
        self.assertEqual(counter.history(self.path), [])
        self.assertEqual(counter.import_stock(self.path, text, "snipe-it", "ANNEX"), 1)
        rows = counter.export_catalog(self.path)["links"]["INSTANCE_OF"]
        self.assertIn(["H-ANNEX", "HUB-3"], rows)
