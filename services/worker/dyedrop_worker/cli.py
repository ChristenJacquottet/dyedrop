"""`dyedrop-worker` command line."""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

REPO_ROOT = next(
    (
        p
        for p in Path(__file__).resolve().parents
        if (p / "packages/schemas/dyedrop.schema.json").is_file()
    ),
    Path.cwd(),
)
PARITY_FIXTURE = REPO_ROOT / "packages" / "schemas" / "fixtures" / "okshift-parity.v1.json"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="dyedrop-worker")
    commands = parser.add_subparsers(dest="command", required=True)

    parity = commands.add_parser(
        "parity-fixture", help="Rewrite the color-engine parity fixture shared with TypeScript."
    )
    parity.add_argument("--out", type=Path, default=PARITY_FIXTURE)
    commands.add_parser(
        "serve", help="Run M0 dependency readiness service (no capture processing)."
    )
    commands.add_parser("init-storage", help="Create private local development buckets if absent.")
    commands.add_parser("doctor", help="Verify real reconstruction GPU and external-tool APIs.")
    mat = commands.add_parser(
        "capture-mat", help="Generate actual-size A4 and US Letter capture mat PDFs."
    )
    mat.add_argument("--out", type=Path, required=True)
    evaluate = commands.add_parser(
        "evaluate-synthetic", help="Measure with independent synthetic masks."
    )
    evaluate.add_argument("--run", type=Path, required=True)
    evaluate.add_argument("--fixture", type=Path, required=True)
    evaluate.add_argument("--out", type=Path, required=True)
    models = commands.add_parser(
        "models", help="Explicitly download reviewed public M1 model checkpoints."
    )
    models.add_argument(
        "--directory",
        type=Path,
        default=Path(os.environ.get("MODEL_CACHE_DIR", str(REPO_ROOT / ".watch/models"))),
    )
    process = commands.add_parser("process", help="Reconstruct a product capture through cleanup.")
    process.add_argument("--video", type=Path, required=True)
    process.add_argument("--out", type=Path, required=True)
    process.add_argument("--profile", choices=["draft", "standard", "high"], default="draft")
    process.add_argument(
        "--models", type=Path, default=Path(os.environ.get("MODEL_CACHE_DIR", "models"))
    )
    process.add_argument("--seed", type=int, default=41)
    process.add_argument(
        "--until",
        choices=["ingest", "frames", "masks", "sfm", "normalize", "train", "cleanup"],
        default="cleanup",
    )
    process.add_argument("--checkpoint-every", type=int, default=5000)

    render_cmd = commands.add_parser(
        "render",
        help="Render a 3DGS product with OKShift colorways and liquid dye sweeps.",
    )
    render_cmd.add_argument("--splat", type=Path, required=True, help="Input .ply or .spz splat.")
    render_cmd.add_argument("--out", type=Path, required=True, help="Output .mp4, .gif, or .png.")
    render_cmd.add_argument("--parts", type=Path, default=None, help="Optional DDPL parts.bin.")
    render_cmd.add_argument(
        "--spec", type=Path, default=None, help="Product/colorway manifest JSON."
    )
    render_cmd.add_argument(
        "--preset",
        choices=["turntable", "dye_cycle", "hero_push", "grid"],
        default="dye_cycle",
    )
    render_cmd.add_argument("--gif", type=Path, default=None, help="Optional looping GIF output.")
    render_cmd.add_argument("--width", type=int, default=1080)
    render_cmd.add_argument("--height", type=int, default=1080)
    render_cmd.add_argument("--fps", type=int, default=30)
    render_cmd.add_argument("--duration", type=float, default=6.0)
    render_cmd.add_argument("--backdrop", choices=["light", "dark"], default="light")
    render_cmd.add_argument("--cpu", action="store_true", help="Force CPU rasterization.")

    demos_cmd = commands.add_parser(
        "demo-assets",
        help="Generate pre-baked rights-cleared 3DGS demo products (.spz + parts.bin).",
    )
    demos_cmd.add_argument("--out", type=Path, required=True)

    args = parser.parse_args(argv)
    if args.command == "capture-mat":
        from .reconstruction.mat import write_mat

        print(json.dumps(write_mat(args.out), indent=2))
        return 0
    if args.command == "evaluate-synthetic":
        from .reconstruction.evaluation import evaluate_synthetic

        result = evaluate_synthetic(args.run, args.fixture, args.out)
        print(json.dumps(result, indent=2))
        return 0 if result["passes_m1_synthetic_psnr"] else 1
    if args.command == "doctor":
        from .reconstruction.doctor import doctor

        print(json.dumps(doctor(), indent=2))
        return 0
    if args.command == "models":
        from .reconstruction.models import download_models

        print(json.dumps(download_models(args.directory), indent=2))
        return 0
    if args.command == "process":
        from .errors import StageError
        from .profiles import PROFILES
        from .reconstruction.capture import CaptureOptions, process_capture

        try:
            result = process_capture(
                CaptureOptions(
                    args.video,
                    args.out,
                    args.models,
                    PROFILES[args.profile],
                    seed=args.seed,
                    until=args.until,
                    checkpoint_every=args.checkpoint_every,
                )
            )
        except StageError as error:
            print(json.dumps(error.report()), file=sys.stderr)
            return 1
        print(json.dumps(result, indent=2))
        return 0
    if args.command == "init-storage":
        from .storage import initialize_buckets

        initialize_buckets()
        return 0
    if args.command == "serve":
        from .health import serve

        serve()
        return 0
    if args.command == "render":
        from .render.pipeline import RenderConfig, render_preset

        result = render_preset(
            RenderConfig(
                splat_path=args.splat,
                out_path=args.out,
                preset=args.preset,
                parts_path=args.parts,
                spec_path=args.spec,
                gif_path=args.gif,
                width=args.width,
                height=args.height,
                fps=args.fps,
                duration_s=args.duration,
                backdrop_mode=args.backdrop,
                use_cuda=not args.cpu,
            )
        )
        print(json.dumps(result, indent=2))
        return 0
    if args.command == "demo-assets":
        from .render.demo_assets import write_demo_catalog

        print(json.dumps(write_demo_catalog(args.out), indent=2))
        return 0
    if args.command == "parity-fixture":
        from .color.parity import write_fixture

        write_fixture(args.out)
        print(f"Wrote {args.out}")
        return 0
    return 2


if __name__ == "__main__":
    sys.exit(main())
