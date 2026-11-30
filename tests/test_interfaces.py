import json
import re
import subprocess
import sys
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from urllib.parse import urlencode

from parts_counter import counter, web
from parts_counter.seed import ROOT


class InterfaceTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "surface.rl"

    def cli(self, *args):
        return subprocess.run(
            [sys.executable, "-m", "parts_counter", "--db", str(self.path), *args],
            cwd=ROOT, capture_output=True, text=True,
        )

    def test_cli_import_check_and_export_real_inventory_example(self):
        imported = self.cli("import", "examples/public-inventory.json", "--replace")
        self.assertEqual(imported.returncode, 0, imported.stderr)
        decision = self.cli("check", "book-digitization")
        self.assertEqual(decision.returncode, 0, decision.stderr)
        self.assertEqual(json.loads(decision.stdout)["status"], "unknown")
        data = self.cli("export")
        self.assertEqual(data.returncode, 0, data.stderr)
        self.assertIn("Fujitsu ScanSnap SV600", data.stdout)

    def test_web_check_checkout_return_import_export_and_edit(self):
        path = counter.working_db(self.path)
        with web.make_server(path, 0) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            conn = HTTPConnection("127.0.0.1", server.server_port, timeout=3)
            try:
                self.web_flow(conn)
            finally:
                conn.close()
                server.shutdown()
                worker.join()

    def web_flow(self, conn):
        def request(method, path, form=None):
            headers = {"Content-Type": "application/x-www-form-urlencoded"} if form else {}
            conn.request(method, path, urlencode(form) if form else None, headers)
            response = conn.getresponse()
            return response.status, response.read().decode()

        status, page = request("GET", "/?kit=ADAPTER")
        self.assertEqual(status, 200)
        self.assertIn("Approved adapter fit", page)
        token = re.search(r'name="token" value="([^"]+)"', page)[1]

        def post(path, **fields):
            return request("POST", path, {"token": token, **fields})

        self.assertEqual(request("POST", "/checkout", {"kit": "ADAPTER"})[0], 403)
        self.assertEqual(post("/checkout", kit="ADAPTER")[0], 303)
        self.assertIn("Kit already checked out", request("GET", "/?kit=ADAPTER")[1])
        annex = request("GET", "/?kit=ANNEX&asset=H-02")[1]
        self.assertIn("H-02 is reserved", annex)
        self.assertIn("held by loan-ADAPTER", annex)
        self.assertIn("Desk history", annex)
        self.assertIn("FOR_HOST / PROVIDES", annex)
        csv = (ROOT / "examples" / "snipe-it.csv").read_text()
        self.assertEqual(post("/stock", csv=csv, format="snipe-it", target="ANNEX")[0], 303)
        self.assertIn("H-ANNEX", request("GET", "/?kit=ANNEX")[1])
        self.assertEqual(post("/return", kit="ADAPTER", loan="loan-ADAPTER")[0], 303)
        self.assertEqual(post("/hold", kit="ADAPTER", loan="demo", item="H-02")[0], 303)
        self.assertIn("H-02 is reserved", request("GET", "/?kit=ADAPTER")[1])
        self.assertEqual(post("/hold", loan="demo", item="C-01")[0], 303)
        self.assertNotIn("H-02 is reserved", request("GET", "/?kit=ADAPTER")[1])
        data = (ROOT / "examples" / "public-inventory.json").read_text()
        self.assertEqual(post("/import", catalog=data, replace="yes")[0], 303)
        self.assertIn("Compatibility unknown", request("GET", "/?kit=book-digitization")[1])
        result = post(
            "/approval", id="local-evidence", part="sv600", host="local-host",
            capability="open-book-scan", adapter="", evidence="urn:test:example", summary="Test only",
        )
        self.assertEqual(result[0], 303, result[1])
        result = post(
            "/approval", id="local-evidence", part="sv600", host="local-host",
            capability="open-book-scan", adapter="", evidence="urn:test:new", summary="<local note>",
        )
        self.assertEqual(result[0], 303, result[1])
        edited = request("GET", "/?kit=book-digitization&approval=local-evidence")[1]
        self.assertIn("Direct fit", edited)
        self.assertIn("&lt;local note&gt;", edited)
        status, result = post("/import", catalog='{"Kit":[{}]}', replace="yes")
        self.assertEqual(status, 400)
        self.assertIn("Kit[1].id", result)
        self.assertEqual(json.loads(request("GET", "/export")[1])["Kit"][0]["id"], "book-digitization")
