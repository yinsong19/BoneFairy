"""Build the self-contained UI from explicit source modules; optional local art is not bundled."""
from pathlib import Path
import argparse
import json

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
ITEM_ORIGIN = "https://pub-26f87282acc6414b8c263f0ec2171831.r2.dev"


def item_mirrors():
    keys = json.loads((SRC / "item-keys.json").read_text(encoding="utf-8"))
    return {name: f"{ITEM_ORIGIN}/{key}" for name, key in keys.items()}


MODULES = (
    "tracker-font", "tracker-engine", "color-ocr", "lexicon", "catalog", "classify", "ledger",
    "prices", "recognition", "window-capture", "item-thumbnails", "visuals", "ledger-app",
)
DATA = {
    "OFFICIAL_ITEMS": SRC / "official-items.json",
    "NPCS": SRC / "npcs.json",
    "EQUIPMENT": SRC / "equipment.json",
    "ITEM_IMAGES": ROOT / "assets" / "item-images.local.json",
}


def build(output=ROOT / "index.html", *, hosted_manual=False, browser_ocr=False, ocr_worker_url=None):
    constants = [f"const HOSTED_MANUAL={json.dumps(hosted_manual or browser_ocr)};",
                 f"const BROWSER_OCR={json.dumps(browser_ocr)};"]
    if ocr_worker_url:
        constants.append(f"const OCR_WORKER_URL={json.dumps(ocr_worker_url)};")
        urls = json.loads((SRC / "item-urls.json").read_text(encoding="utf-8"))
        constants.append(f"const ITEM_MIRRORS={json.dumps(item_mirrors(), ensure_ascii=False, separators=(',', ':'))};")
        constants.append(f"const ITEM_URLS={json.dumps(urls, ensure_ascii=False, separators=(',', ':'))};")
    for name, path in DATA.items():
        value = {} if name == "ITEM_IMAGES" and (hosted_manual or browser_ocr or not path.is_file()) else json.loads(path.read_text(encoding="utf-8"))
        constants.append(f"const {name}={json.dumps(value, ensure_ascii=False, separators=(',', ':'))};")
    bundle = "\n".join(constants + [(SRC / f"{module}.js").read_text(encoding="utf-8") for module in MODULES])
    if "</script" in bundle.lower():
        raise ValueError("Unexpected script closing tag in generated bundle")
    page = (SRC / "page.html").read_text(encoding="utf-8")
    if page.count("/* BUILD_JS */") != 1 or page.count("/* BUILD_CSS */") != 1:
        raise ValueError("Expected one placeholder for JS and CSS")
    if browser_ocr:
        policy = ("default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; "
                  "style-src 'unsafe-inline'; img-src 'self' data: https://xyq.163.com "
                  f"https://nie.res.netease.com https://xyq.res.netease.com {ITEM_ORIGIN}; connect-src 'self'; "
                  "worker-src 'self'; base-uri 'none'; form-action 'none'")
        import html
        page = page.replace("<head>", '<head>\n    <meta http-equiv="Content-Security-Policy" content="' +
                            html.escape(policy, quote=True) + '">', 1)
    css = (SRC / "ledger.css").read_text(encoding="utf-8")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(page.replace("/* BUILD_CSS */", css).replace("/* BUILD_JS */", bundle), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "index.html")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--browser-ocr", action="store_true", help="use local browser worker; requires HTTPS and OCR assets")
    mode.add_argument("--hosted-manual", action="store_true", help="build static app without OCR or legacy data import")
    args = parser.parse_args()
    build(args.output, hosted_manual=args.hosted_manual, browser_ocr=args.browser_ocr)
    print(f"Built {args.output}")
