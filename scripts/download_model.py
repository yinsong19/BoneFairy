"""Fetch the pinned RapidOCR model explicitly and verify it before installing."""
from hashlib import file_digest
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

URL = ("https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/"
       "onnx/PP-OCRv6/rec/PP-OCRv6_rec_medium.onnx")
SHA256 = "eef444829dbbe18d7fea59a3f6eb75647518d2b3a9568d27c92e42940204894b"
TARGET = Path(__file__).resolve().parents[1] / "runtime" / "rec.onnx"


def digest(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def main():
    if TARGET.exists():
        if digest(TARGET) != SHA256:
            raise SystemExit("Existing model has a different SHA-256. Move it aside before retrying.")
        print(f"Verified existing model: {TARGET}")
        return
    temp = None
    try:
        with NamedTemporaryFile(dir=TARGET.parent, delete=False) as output:
            temp = Path(output.name)
            with urlopen(URL, timeout=60) as response:
                size = 0
                while chunk := response.read(1024 * 1024):
                    size += len(chunk)
                    if size > 100_000_000:
                        raise ValueError("Download exceeded the expected size limit")
                    output.write(chunk)
        if digest(temp) != SHA256:
            raise ValueError("Download SHA-256 does not match the pinned model")
        temp.replace(TARGET)
        print(f"Installed verified model: {TARGET}")
    except (OSError, ValueError) as error:
        raise SystemExit(f"Model not installed: {error}") from error
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
