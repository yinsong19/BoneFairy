"""Integration tests against a local HTTP server using a synthetic recognizer."""
import http.client
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest

from start import LedgerServer


class ServerTest(unittest.TestCase):
    def setUp(self):
        self.root = TemporaryDirectory()
        self.addCleanup(self.root.cleanup)
        root = Path(self.root.name)
        (root / "index.html").write_text("synthetic ledger", encoding="utf-8")
        (root / "private.txt").write_text("not served", encoding="utf-8")
        self.server = LedgerServer(0, root, lambda _: {"text": "测试", "confidence": 0.9})
        thread = Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)

    def request(self, method, path, body=None, **headers):
        with_connection = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            with_connection.request(method, path, body, headers)
            response = with_connection.getresponse()
            return response.status, response.read()
        finally:
            with_connection.close()

    def test_public_routes_and_manual_mode(self):
        self.assertEqual(self.request("GET", "/?demo=1"), (200, b"synthetic ledger"))
        self.assertEqual(self.request("HEAD", "/"), (200, b""))
        self.assertEqual(self.request("GET", "/private.txt")[0], 404)
        self.assertEqual(self.request("GET", "/assets/")[0], 404)
        self.assertTrue(json.loads(self.request("GET", "/api/model")[1])["available"])
        self.server.recognize = None
        self.assertFalse(json.loads(self.request("GET", "/api/model")[1])["available"])
        self.assertEqual(self.post({"lines": ["mock"]})[0], 503)

    def post(self, body):
        return self.request("POST", "/api/lines", json.dumps(body),
                            Origin=f"http://127.0.0.1:{self.server.server_port}",
                            **{"Content-Type": "application/json"})

    def test_ocr_contract(self):
        status, body = self.post({"lines": ["mock"]})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["lines"], [{"text": "测试", "confidence": 0.9}])
        self.assertEqual(self.post({"lines": []})[0], 400)
        self.assertEqual(self.post({"lines": [1]})[0], 400)
        self.assertEqual(self.request("POST", "/api/lines", "{}")[0], 403)


if __name__ == "__main__":
    unittest.main()
