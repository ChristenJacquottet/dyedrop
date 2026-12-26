# DyeDrop

### **Film it once. Drop it in every color.**

An open-source **3D Gaussian Splat colorway studio**, shading-preserving **OKLab recolor engine**, and liquid **`dye_cycle` renderer**. Recolor any `.ply` or `.spz` directly in your browser — **no CUDA or server required to view**.

> **Status (`v0.1` viewer-first release):** Interactive browser recoloring, Spark 2.4.0 `.spz` rendering, and synthetic M1 reconstruction (`30.73 dB` held-out PSNR) run today. **Open gate:** M1 real-capture acceptance (a rights-cleared physical sneaker filmed on the printed A4 calibration mat with a ruler-checked 50 mm bar) and M2 full GPU part-lifting/decimation gates remain open — see [Honest Scope & Open Milestone Gates](#honest-scope--open-milestone-gates) and [docs/DECISIONS.md](docs/DECISIONS.md).

<p align="center">
  <img src="docs/assets/hero-dye-cycle.gif" alt="DyeDrop liquid dye_cycle sweep over a Procedural 3DGS Demo sneaker with a locked badge" width="540" />
</p>

<p align="center">
  <em>Rendered with <code>dyedrop-worker render --preset dye_cycle</code> on a Procedural 3DGS Demo (53.8k Gaussians, 482 KB <code>.spz</code>). Notice the locked obsidian-and-gold badge stays untouched across every colorway and sweep frame while studio lighting and fabric shading stay intact.</em>
</p>

|             Procedural 3DGS Demo — Trail Runner (6 Colorways)              |              Procedural 3DGS Demo — Studio Matte Bottle (6 Colorways)               |
| :------------------------------------------------------------------------: | :---------------------------------------------------------------------------------: |
| ![Trail Runner 6-colorway studio grid](docs/assets/hero-colorway-grid.png) | ![Studio Matte Bottle 6-colorway studio grid](docs/assets/bottle-colorway-grid.png) |

---

## How It Works

```text
  1. Capture / Splat               2. Part Labels + Compact SPZ        3. Live Colorways & Drops
┌────────────────────┐           ┌──────────────────────────────┐     ┌───────────────────────────────┐
│ Phone video (.mp4) │─process──▶│ 3DGS .ply → Niantic .spz v2  │────▶│ Spark 2.4.0 Browser Studio    │
│   or any existing  │           │ + fail-closed DDPL v2 lock   │     │ • Live OKShift recolor        │
│   .ply / .spz scan │           │   bitset (logos stay locked) │     │ • Rising liquid Dye Sweep     │
└────────────────────┘           └──────────────────────────────┘     │ • Shareable ?drop= links      │
                                                                      │ • 6s browser & CLI video      │
                                                                      └───────────────────────────────┘
```

---

## 30-Second Quickstart (No CUDA or Server Required to View)

Try the live **Spark 2.4.0** 3D Gaussian Splat Studio locally in 30 seconds — no Docker, no GPU worker, and no database needed:

```sh
pnpm install
pnpm --filter @dyedrop/studio dev
```

Open **`http://127.0.0.1:8742`**. The landing page lets you rotate and recolor a pocket radio, sneaker or bottle, and **Open Studio** carries the same object and color into the viewer. Go straight to Studio at `http://127.0.0.1:8742/?product=sneaker` in any WebGL2 browser:

- **Recolor the pocket radio**, a procedural object generated in your browser (234,697 splats). Its timings are in [docs/BENCHMARKS.md](docs/BENCHMARKS.md).
- **Switch between two bundled Procedural 3DGS Demos** (**Trail Runner** `482 KB` / `210 KB` mobile-lite `.spz`, and **Studio Matte Bottle** `395 KB` / `175 KB` mobile-lite `.spz`), measured at ~52–69 FPS in desktop Chrome on an RTX 4090 (both desktop and desktop-emulated mobile viewports — physical phone FPS is not yet measured) with ~1.6–4.0 ms live OKShift recoloring.
- **Drag and drop your own `.ply` or `.spz`** (from Luma, Polycam, Scaniverse, Nerfstudio, or `gsplat`) straight into the viewport for instant experimental OKLab color grouping, part locking, recoloring, and dye sweeps.
- **Test mobile-ready Drop Mode** at `http://127.0.0.1:8742/?drop=sneaker&c=cobalt` (or click **Share Drop**): auto-rotating 3DGS viewer, floating colorway pills, OKLab-tinted studio cyclorama, and live URL query sync.
- **Export a 6s Dye-Cycle video** (`1:1` square or `9:16` vertical) directly in Chrome via `MediaRecorder`, or render 1080p MP4/GIFs via the worker CLI below.

> Static production build (`pnpm --filter @dyedrop/studio build`) emits a self-contained relative-path bundle (`base: './'`) ready for GitHub Pages (`.github/workflows/pages.yml`) or Vercel with zero backend.

---

## Engineering Highlights

- **Exact OKLab Shading-Ratio Math (`~5.0e-8` TS↔Python Parity):** Recolors 3DGS spherical-harmonic DC coefficients (and desaturates higher-order SH) in perceptual OKLab space while preserving baked softbox highlights, micro-texture, and ambient occlusion. Verified across **20,300 seeded cross-language parity vectors** (10,000 recolor + 10,000 dye-sweep + 300 OKLab, max error `4.999999e-8` vs `1e-3` tolerance).
- **3D Ground-Relief Off-Center Recovery (`12.1 → 31.7 dB`):** When filming a product beside a printed calibration mat, center-point SAM can hit a flat floor tile. DyeDrop verifies 3D relief above the RANSAC ground plane (using inlier-only MAD noise sigma and orbit compactness/centrality bounds) and re-seeds SAM 2 from above-plane sparse 3D product geometry.
- **10-State-Group Crash-Resumable `gsplat` Training:** Survives a real mid-training `SIGKILL` by atomically checkpointing Gaussian tensors, all Adam moments, exposure parameters/optimizer, MCMC strategy state, LR schedule, and CPU/CUDA/NumPy/Python RNG states (`0.028 dB` delta vs uninterrupted training).
- **Spark 2.4.0 + Niantic SPZ v2 + Fail-Closed DDPL v2:** Compresses 3DGS `.ply` clouds **~5–10×** into standard Niantic SPZ v2 (`NGSP`, 24-bit fixed-point positions, quantized scales/quats/alphas/SH) verified directly against `@sparkjsdev/spark@2.4.0`'s official Rust/WASM `transcodeSpz`. Part sidecars use **DDPL v2** with a mandatory trailing lock bitset that fails closed on truncation or malformed tails so locked logos stay protected across desktop/lite decimation and every render frame.
- **Zero-LGPL Apache-2.0 Dependency Hygiene:** Every installed npm and Python dependency (**260 package versions**) is checked automatically by `tools/licenses.mjs`. The optional Linux reconstruction container compiles NumPy from SHA-pinned source without `libquadmath` and isolates COLMAP, FFmpeg, and Blender as separate external executables.

### M1 Synthetic Reconstruction Result (`30.73 dB` Independent Held-Out PSNR)

|                       Source Frame (Synthetic Bottle)                       |             Held-Out `gsplat` Reconstruction (`30.73 dB` Masked PSNR)              |
| :-------------------------------------------------------------------------: | :--------------------------------------------------------------------------------: |
| ![Synthetic bottle source capture](docs/assets/synthetic-bottle-source.jpg) | ![Synthetic bottle held-out 3DGS render](docs/assets/synthetic-bottle-heldout.png) |

---

## Render CLI (`dyedrop-worker render`)

Render high-craft looping `dye_cycle`, `turntable`, `hero_push`, or `grid` visuals directly from any `.ply` or `.spz` + `parts.bin` + colorway JSON manifest (uses CUDA `gsplat` when available, with an antialiased EWA CPU rasterizer fallback + FFmpeg MP4/GIF encoding):

```sh
# Generate or regenerate the bundled procedural 3DGS demo assets (.spz + parts.bin)
uv run --project services/worker --locked dyedrop-worker demo-assets --out apps/studio/public/demos

# Render a looping 1080p MP4 + optimized hero GIF
uv run --project services/worker --locked dyedrop-worker render \
  --splat apps/studio/public/demos/sneaker/splat.spz \
  --parts apps/studio/public/demos/sneaker/parts.bin \
  --spec apps/studio/public/demos/sneaker/product.json \
  --preset dye_cycle \
  --out out/sneaker-dye-cycle.mp4 \
  --gif out/sneaker-dye-cycle.gif \
  --width 1080 --height 1080 --fps 30 --duration 6.0
```

Supported presets: `dye_cycle` (360° orbit + liquid dye sweeps across colorways), `turntable` (single colorway orbit), `hero_push` (dolly reveal + sweep), and `grid` (multi-colorway studio contact sheet PNG).

---

## GPU Reconstruction CLI (Optional Docker Pipeline)

Turn a local product turntable video into a cleaned 3DGS `.ply` with COLMAP, SAM 2.1 Large, and `gsplat` MCMC inside an isolated offline Docker container (multi-arch `TORCH_CUDA_ARCH_LIST="7.5;8.0;8.6;8.9;9.0;12.0+PTX"` build target; verified on RTX 4090 `sm_89`):

```sh
# 1. Build optional reconstruction image & download SHA-256 pinned public checkpoints
just m1-image
just m1-models
just m1-doctor

# 2. Generate printable actual-size A4 / US Letter ArUco calibration mats
node tools/reconstruction.mjs capture-mat --out /runs/mat

# 3. CPU capture preflight -> offline GPU reconstruction + HTML review report
node tools/capture-preflight.mjs path/to/capture.mp4 --out .watch/m1/my-run
node tools/capture-preflight.mjs path/to/capture.mp4 --out .watch/m1/my-run --reconstruct
```

See [docs/M1-ACCEPTANCE.md](docs/M1-ACCEPTANCE.md) and [docs/BENCHMARKS.md](docs/BENCHMARKS.md) for measured timings, peak VRAM, and offline synthetic benchmarks.

---

## Honest Scope & Open Milestone Gates

We keep claims strictly tied to observed evidence:

- **Studio demos** (`Pocket radio`, `Trail Runner` and `Studio Matte Bottle`) are explicitly labeled **Procedural 3DGS Demo** assets so visitors can inspect real `.spz` loading, Spark 2.4.0 rendering, OKShift recoloring, and locked badges without filming a video. They are not real-camera reconstructions. The radio has no `.spz` file; its points are computed in the browser.
- **Drag-and-drop `.ply`/`.spz` clustering** is an experimental in-browser OKLab color grouping heuristic (groups splats by perceptual color and position, not semantic parts).
- **Preview M2 modules** (`parts.py` `preview_depth_projection_v1` and `spz.py` `scale_proxy_decimation_v1`) run on CPU with unit-tested part lifting and fail-closed DDPL v2 lock bitsets; full [SPEC.md](SPEC.md) §10.2.8/§10.2.9 GPU FlashSplat transmittance×alpha lifting and 16-view projected-area decimation gates (held-out mIoU ≥ 0.75, leakage ≤ 1.5, logo SSIM ≥ 0.97) remain open.
- **M1 real-capture scale gate** remains open pending a single rights-cleared real sneaker filmed on the printed A4 mat with a ruler-checked 50 mm scale bar.
- **Multi-arch CUDA portability:** `Dockerfile.reconstruction-base` builds for `TORCH_CUDA_ARCH_LIST="7.5;8.0;8.6;8.9;9.0;12.0+PTX"`; RTX 4090 (`sm_89`) is the currently hardware-verified CUDA target.

---

## Local Development & Verification

Prerequisites for full repository checks: Node 24.14.1, pnpm 12.18.0, uv 0.13.7 (manages Python 3.12), and optionally Docker + GNU make for the full local stack (`apps/web`, Supabase Postgres/Auth, MinIO).

```sh
node tools/install.mjs   # locked JS + Python workspace dependencies
just check               # all 13 fast CPU phases (lint, types, TS/Python/Node tests, SQL fixture, guards, 260 licenses)
just browser             # desktop + mobile Playwright verification (web shell + Spark 2.4.0 3DGS Studio & Drop mode)
```

| Command                             | Purpose                                                                                                                        |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm --filter @dyedrop/studio dev` | Launch the interactive 3DGS Studio locally on `127.0.0.1:8742`                                                                 |
| `just check`                        | Run all 13 fast CPU verification phases (lint, format, types, tests, schema freshness, SQL contract fixture, guards, licenses) |
| `just browser`                      | Build production `@dyedrop/studio` + `@dyedrop/web` and verify the landing page, Studio and Drop mode in Playwright            |
| `just codegen`                      | Regenerate TypeScript and Pydantic contracts from `packages/schemas/dyedrop.schema.json`                                       |
| `make dev` / `just integration`     | Optional full local stack (Supabase CLI + MinIO + Next.js web + worker readiness)                                              |
| `just gpu`                          | Verify CUDA GPU visibility inside the Docker worker container                                                                  |
| `just hooks`                        | Enable local pre-commit guard and Conventional Commit hooks                                                                    |

---

## Documentation & License

- [SPEC.md](SPEC.md) — full product and architecture specification
- [docs/DECISIONS.md](docs/DECISIONS.md) — append-only architectural decision log
- [docs/BENCHMARKS.md](docs/BENCHMARKS.md) — measured timings, PSNR/SSIM/LPIPS, and hardware receipts
- [docs/M0-ACCEPTANCE.md](docs/M0-ACCEPTANCE.md) & [docs/M1-ACCEPTANCE.md](docs/M1-ACCEPTANCE.md) — milestone evidence and open gates
- [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md) & [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) — license inventory and upstream attributions

Project source code is licensed under **[Apache-2.0](LICENSE)**. Upstream tools, runtimes, and model checkpoints retain their own licenses and notices.
