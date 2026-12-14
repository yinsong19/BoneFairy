"""Create a shareable source-only ZIP from an explicit allowlist."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile
import json

ROOT = Path(__file__).resolve().parents[1]
FILES = """
.editorconfig
.gitattributes
.gitignore
.github/ISSUE_TEMPLATE/bug_report.md
.github/pull_request_template.md
.github/workflows/ci.yml
.github/workflows/pages.yml
CHANGELOG.md
CONTRIBUTING.md
LICENSE
README.md
SECURITY.md
THIRD_PARTY_NOTICES.md
docs/ARCHITECTURE.md
docs/RELEASING.md
package.json
requirements.txt
start.py
start-windows.cmd
runtime/ocr_model.py
scripts/build.py
scripts/build_pages.py
scripts/download_model.py
scripts/package_source.py
src/catalog.js
src/classify.js
src/color-ocr.js
src/equipment.json
src/item-thumbnails.js
src/item-keys.json
src/item-urls.json
src/ledger-app.js
src/ledger.css
src/ledger.js
src/lexicon.js
src/npcs.json
src/ocr/cache-service-worker.js
src/ocr/worker.js
src/official-items.json
src/page.html
src/prices.js
src/recognition.js
src/tracker-engine.js
src/tracker-font.js
src/visuals.js
src/window-capture.js
tests/build.test.cjs
tests/contrast.test.cjs
tests/dictionary.test.cjs
tests/inference.test.cjs
tests/ledger.test.cjs
tests/model-download.test.cjs
tests/prices.test.cjs
tests/recognition.test.cjs
tests/runtime-cache.test.cjs
tests/visuals.test.cjs
tests/test_server.py
""".split()


def main():
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    name = f"mhxy-run-ledger-{version}"
    target = ROOT / "dist" / f"{name}-source.zip"
    paths = [(path, ROOT / path) for path in FILES]
    for path, source in paths:
        if not source.is_file() or not source.resolve().is_relative_to(ROOT):
            raise SystemExit(f"Invalid source package path: {path}")
    target.parent.mkdir(exist_ok=True)
    with ZipFile(target, "w", ZIP_DEFLATED) as output:
        for path, source in paths:
            output.write(source, f"{name}/{path}")
    print(target.relative_to(ROOT))


if __name__ == "__main__":
    main()
