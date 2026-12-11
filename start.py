"""Serve the local ledger. No remote access, upload storage or model auto-download."""

import argparse
import json
import mimetypes
import os
import re
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
ASSET = re.compile(r"/assets/items-v15/[0-9a-f]{20}\.(?:jpg|png|gif|webp)")
ENGINE = "PP-OCRv6_medium_rec"
MAX_BODY = 2_000_000


class LedgerHandler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def send_payload(self, payload, content_type, status=HTTPStatus.OK):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)

    def send_json(self, payload, status=HTTPStatus.OK):
        self.send_payload(json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                          "application/json; charset=utf-8", status)

    def allowed_host(self):
        port = self.server.server_port
        return self.headers.get("Host") in {f"127.0.0.1:{port}", f"localhost:{port}"}

    def do_GET(self):
        if not self.allowed_host():
            return self.send_json({"error": "local host required"}, HTTPStatus.FORBIDDEN)
        path = urlsplit(self.path).path
        if path == "/api/model":
            enabled = self.server.recognize is not None
            return self.send_json({"engine": ENGINE if enabled else None, "provider": "CPU",
                                   "version": 3, "available": enabled})
        if path in {"/", "/index.html"}:
            target = self.server.site_root / "index.html"
            content_type = "text/html; charset=utf-8"
        elif ASSET.fullmatch(path):
            target = self.server.site_root / path.lstrip("/")
            content_type = mimetypes.guess_type(path)[0] or "application/octet-stream"
        else:
            return self.send_error(HTTPStatus.NOT_FOUND)
        if not target.resolve().is_relative_to(self.server.site_root) or not target.is_file():
            return self.send_error(HTTPStatus.NOT_FOUND)
        self.send_payload(target.read_bytes(), content_type)

    do_HEAD = do_GET

    def do_POST(self):
        if self.path != "/api/lines":
            return self.send_error(HTTPStatus.NOT_FOUND)
        if not self.allowed_host() or self.headers.get("Origin") != "http://" + self.headers["Host"]:
            return self.send_json({"error": "local origin required"}, HTTPStatus.FORBIDDEN)
        if self.server.recognize is None:
            return self.send_json({"error": "OCR disabled"}, HTTPStatus.SERVICE_UNAVAILABLE)
        if self.headers.get_content_type() != "application/json":
            return self.send_json({"error": "JSON required"}, HTTPStatus.UNSUPPORTED_MEDIA_TYPE)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= MAX_BODY:
                return self.send_json({"error": "invalid request size"}, HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
            request = json.loads(self.rfile.read(size))
            lines = request.get("lines") if isinstance(request, dict) else None
            if not isinstance(lines, list) or not 1 <= len(lines) <= 18 or not all(isinstance(line, str) for line in lines):
                raise ValueError("invalid lines")
            results = [self.server.recognize(line) for line in lines]
        except (ValueError, TypeError, OSError):
            return self.send_json({"error": "invalid line image or request"}, HTTPStatus.BAD_REQUEST)
        except RuntimeError:
            return self.send_json({"error": "local inference failed"}, HTTPStatus.INTERNAL_SERVER_ERROR)
        self.send_json({"engine": ENGINE, "lines": results})


class LedgerServer(ThreadingHTTPServer):
    def __init__(self, port, site_root=ROOT, recognize=None):
        self.site_root = site_root.resolve()
        self.recognize = recognize
        super().__init__(("127.0.0.1", port), LedgerHandler)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manual", action="store_true", help="start without OCR dependencies or model")
    parser.add_argument("--model", type=Path, default=ROOT / "runtime" / "rec.onnx")
    parser.add_argument("--port", type=int, default=os.environ.get("MHXY_OCR_PORT", "18765"))
    parser.add_argument("--no-open", action="store_true", help="do not open a browser")
    args = parser.parse_args()
    if not (ROOT / "index.html").is_file():
        parser.error("Build first: python scripts/build.py")
    recognize = None
    if not args.manual:
        if not args.model.is_file():
            parser.error("OCR model not found; run python scripts/download_model.py or use --manual")
        try:
            from runtime.ocr_model import create_recognizer
            recognize = create_recognizer(args.model)
        except (ImportError, RuntimeError, OSError) as error:
            parser.error(f"OCR startup failed: {error}; use --manual for recording only")
    with LedgerServer(args.port, recognize=recognize) as server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"{url} ({'manual' if args.manual else ENGINE})", flush=True)
        if not args.no_open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
