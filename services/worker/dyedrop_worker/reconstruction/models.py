"""Explicit public model downloads, outside source control and default images."""

from __future__ import annotations

import os
import urllib.request
from pathlib import Path

from .files import digest, write_json

MODELS = {
    "sam2.1_hiera_large.pt": (
        "https://dl.fbaipublicfiles.com/segment_anything_2/092824/sam2.1_hiera_large.pt",
        "2647878d5dfa5098f2f8649825738a9345572bae2d4350a2468587ece47dd318",
    ),
    "torch/hub/checkpoints/alexnet-owt-7be5be79.pth": (
        "https://download.pytorch.org/models/alexnet-owt-7be5be79.pth",
        "7be5be791159472b1fbf3c69796f7cb30dca7ad8466c2df70058c37116cdee02",
    ),
}


def verify_model(path: Path, name: str) -> None:
    if not path.is_file() or digest(path) != MODELS[name][1]:
        raise RuntimeError(f"Missing or unverified model {name}; run the explicit models recipe")


def download_models(directory: Path) -> dict:
    records = {}
    for name, (url, expected) in MODELS.items():
        path = directory / name
        path.parent.mkdir(parents=True, exist_ok=True)
        if not path.is_file():
            temporary = path.with_suffix(path.suffix + ".download")
            with (
                urllib.request.urlopen(url, timeout=120) as response,
                temporary.open("wb") as output,
            ):
                while block := response.read(1024 * 1024):
                    output.write(block)
            checksum = digest(temporary)
            if expected and not checksum.startswith(expected):
                raise RuntimeError(f"Model checksum mismatch: {name}")
            os.replace(temporary, path)
        checksum = digest(path)
        if expected and not checksum.startswith(expected):
            raise RuntimeError(f"Cached model checksum mismatch: {name}")
        records[name] = {"url": url, "sha256": checksum, "bytes": path.stat().st_size}
    write_json(directory / "download-manifest.json", records)
    return records
