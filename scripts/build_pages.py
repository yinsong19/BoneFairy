"""Create the static public OCR site without packaging local data or screenshots."""
import argparse
import json
import shutil
import tarfile
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import Request, urlopen

from build import ROOT, build, item_mirrors
from download_model import SHA256 as MODEL_SHA
from download_model import TARGET, URL as MODEL_MIRROR, digest, main as download_model

ORT_VERSION = "1.23.2"
ORT_SHA = "0b8707d7efab9a2bea63564d66cad79e897cfd0bd627e5ae000488ffc1c45c7d"
ORT_URL = f"https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-{ORT_VERSION}.tgz"
ORT_FILES = ("ort.wasm.min.js", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm")
NOTICE_FILES = {
    "LICENSE": "2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c",
    "ThirdPartyNotices.txt": "e9e90971a8e75a9a8ac0c6412e29c1202d079998389915aa485f46c816c3b4cc",
}


def verified_download(url, target, sha, limit):
    if target.is_file() and digest(target) == sha:
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with NamedTemporaryFile(dir=target.parent, delete=False) as stream:
            temporary = Path(stream.name)
            with urlopen(Request(url, headers={"User-Agent": "BoneFairy-static-build"}), timeout=60) as response:
                size = 0
                while chunk := response.read(1024 * 1024):
                    size += len(chunk)
                    if size > limit:
                        raise ValueError("Upstream asset exceeds expected size")
                    stream.write(chunk)
        if digest(temporary) != sha:
            raise ValueError(f"SHA-256 mismatch: {target.name}")
        temporary.replace(target)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def stage(output, cache, model):
    # Refuse to package a directory with leftovers, and do not delete user files.
    if output.exists():
        raise ValueError("Pages output already exists; use a new directory")
    if model == TARGET:
        download_model()
    if digest(model) != MODEL_SHA:
        raise ValueError("Unexpected OCR model SHA-256")
    archive = cache / f"onnxruntime-web-{ORT_VERSION}.tgz"
    verified_download(ORT_URL, archive, ORT_SHA, 40_000_000)
    for name, sha in NOTICE_FILES.items():
        verified_download(f"https://raw.githubusercontent.com/microsoft/onnxruntime/v{ORT_VERSION}/{name}",
                          cache / f"ORT-{name}", sha, 2_000_000)
    # Metadata comes from the same pinned weights, so CTC output and charset agree.
    import onnxruntime as ort

    session = ort.InferenceSession(str(model), providers=["CPUExecutionProvider"])
    chars = [""] + session.get_modelmeta().custom_metadata_map["character"].split("\n") + [" "]
    del session
    assets = output / "ocr-v1"
    assets.mkdir(parents=True)
    with tarfile.open(archive) as tar:
        for name in ORT_FILES:
            source = tar.extractfile(f"package/dist/{name}")
            if source is None:
                raise ValueError(f"ORT package missing {name}")
            with source, (assets / name).open("wb") as sink:
                shutil.copyfileobj(source, sink)
    for name in NOTICE_FILES:
        shutil.copyfile(cache / f"ORT-{name}", assets / f"ORT-{name}")
    shutil.copyfile(model, assets / "model.onnx")
    (assets / "characters.json").write_text(json.dumps(chars, ensure_ascii=False), encoding="utf-8")
    runtime = {name: digest(assets / name) for name in (*ORT_FILES, "characters.json")}
    model_config = {"mirror": MODEL_MIRROR, "bytes": model.stat().st_size, "sha256": MODEL_SHA,
                    "runtime": runtime}
    worker = (ROOT / "src" / "ocr" / "worker.js").read_text(encoding="utf-8")
    marker = "/* @pages-model */"
    if worker.count(marker) != 1:
        raise ValueError("Missing or duplicate worker model configuration marker")
    (assets / "worker.js").write_text(
        worker.replace(marker, f"const MODEL = {json.dumps(model_config)};"), encoding="utf-8"
    )
    image_urls = json.loads((ROOT / "src" / "item-urls.json").read_text(encoding="utf-8"))
    service = (ROOT / "src" / "ocr" / "cache-service-worker.js").read_text(encoding="utf-8")
    (output / "ocr-cache.js").write_text(
        service.replace("/* @item-urls */", json.dumps(sorted(set(image_urls.values()) | set(item_mirrors().values())))), encoding="utf-8"
    )
    worker_sha = digest(assets / "worker.js")
    build(output / "index.html", browser_ocr=True, ocr_worker_url=f"./ocr-v1/worker.js?v={worker_sha}")
    (output / ".nojekyll").touch()
    for name in ("LICENSE", "THIRD_PARTY_NOTICES.md"):
        shutil.copyfile(ROOT / name, output / name)
    files = {str(path.relative_to(output).as_posix()): {"sha256": digest(path), "size": path.stat().st_size}
             for path in sorted(output.rglob("*")) if path.is_file()}
    (output / "release.json").write_text(json.dumps(files, indent=2) + "\n", encoding="utf-8")
    print(f"Built {output}: {len(files)} PUBLIC files, {sum(v['size'] for v in files.values()):,} bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "dist" / "pages")
    parser.add_argument("--cache", type=Path, default=ROOT / "dist" / "pages-cache")
    parser.add_argument("--model", type=Path, default=TARGET)
    args = parser.parse_args()
    stage(args.output.resolve(), args.cache.resolve(), args.model.resolve())
