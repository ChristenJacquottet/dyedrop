"""Build pinned NumPy with internal C BLAS/LAPACK fallbacks, no libquadmath."""

import hashlib
import json
import subprocess
import tarfile
import urllib.request
from pathlib import Path

root = Path("/opt/numpy-source")
root.mkdir(exist_ok=True)
archive = root / "numpy-2.5.4.tar.gz"
url = (
    "https://files.pythonhosted.org/packages/95/b0/"
    "c7453d0b6e2073c3264468b106ee1563750cecc910965e67357e3698c83e/numpy-2.5.4.tar.gz"
)
expected = "9a94cf751c9ad8ebaa835bcd3d40dacf8534ad086b88c38029b65123c7999d2a"
urllib.request.urlretrieve(url, archive)
with archive.open("rb") as source:
    if hashlib.file_digest(source, "sha256").hexdigest() != expected:
        raise RuntimeError("NumPy source hash mismatch")
with tarfile.open(archive) as source:
    source.extractall(root, filter="data")
directory = root / "numpy-2.5.4"
subprocess.run(
    [
        "/app/.venv/bin/python",
        "-m",
        "build",
        "--wheel",
        "--no-isolation",
        "--skip-dependency-check",
        "-Csetup-args=-Dblas=none",
        "-Csetup-args=-Dlapack=none",
        "-Csetup-args=-Dallow-noblas=true",
        "-Csetup-args=-Dcpu-dispatch=",
        "-Ccompile-args=-j4",
    ],
    cwd=directory,
    check=True,
)
wheel = next((directory / "dist").glob("*.whl"))
subprocess.run(
    [
        "uv",
        "pip",
        "install",
        "--python",
        "/app/.venv/bin/python",
        "--no-deps",
        "--reinstall",
        str(wheel),
    ],
    check=True,
)
subprocess.run(
    [
        "/app/.venv/bin/python",
        "-c",
        "import numpy as np,pathlib; "
        "assert np.allclose(np.linalg.svd(np.eye(3))[1],1); "
        "assert 'quadmath' not in pathlib.Path('/proc/self/maps').read_text()",
    ],
    check=True,
)
(root / "build.json").write_text(
    json.dumps(
        {
            "version": "2.5.4",
            "source_sha256": expected,
            "blas": "internal C fallback",
            "lapack": "internal C fallback",
            "wheel_sha256": hashlib.sha256(wheel.read_bytes()).hexdigest(),
        },
        indent=2,
    )
)
