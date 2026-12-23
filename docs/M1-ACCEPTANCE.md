# M1 reconstruction acceptance

Status: **one independent review complete, required fixes verified, and physical-scale acceptance awaiting a real sneaker capture on the printed A4 mat**. The Objectron runs provide real-image diagnostics.

## Gates

- [x] The normal `dyedrop-worker process --video ... --profile draft --out ...` entry point runs ingest, sharp frames, SAM 2 propagation, camera recovery, normalization, gsplat MCMC training and cleanup.
- [x] Two generated synthetic products pass masked held-out PSNR >= 28 dB using independent ground-truth foreground masks; shoe 29.906819 dB, bottle 29.744685 dB; SSIM/LPIPS, timings and peak VRAM recorded.
- [ ] A real sneaker capture on the printed A4 mat succeeds. Supply the rights-cleared local capture path and measured 50 mm print bar.
- [x] A real mid-training process kill followed by the same command restores Gaussian parameters, optimizer moments, exposure parameters, schedule and CPU/CUDA/NumPy/Python RNG states from a durable checkpoint. Compare with an uninterrupted run; disclose GPU nondeterminism rather than claiming bitwise equality without proof.
- [x] Required CPU checks, focused GPU/API/failure tests and generated-artifact validation pass. Models, videos, renders and splats remain ignored and uncommitted.
- [x] Evidence and reviewed local Conventional Commits are complete.
- [x] One independent technical review is reported and required fixes are verified by the implementation owner. See [review dispositions](REVIEWS.md).

## Current implementation boundary

Run `node tools/capture-preflight.mjs "<local capture path>" [--out "<dir>"]` with a locally built M1 image to check a capture before reserving the GPU. It requires a local Docker pipe or socket, runs the regular worker through sharp-frame selection in an offline CPU container and writes `review.html` for both partial passes and rejected inputs. Pass `--reconstruct` with the same `--out` folder (`node tools/capture-preflight.mjs "<local capture path>" --out "<dir>" --reconstruct`) to continue offline on the local GPU: the worker verifies and skips completed `ingest` and `frames`, checks 3D ground-plane relief (re-seeding SAM 2 from above-plane sparse product geometry when the midpoint landed on a flat surface beside an off-center product), exports `model/splat.ply`, and updates `review.html` with held-out renders, seed-mask check, stage timings, capture warnings and mat-scale status. Preflight and synthetic runs leave the physical printed-mat, scale and real-capture acceptance gates open.

The optional `services/worker/Dockerfile.reconstruction` image is separate from the M0 local services and CPU checks. CUDA 12.8.1 development base is digest-pinned. PyTorch 2.8.0 / torchvision 0.23.0 match the upstream CUDA 12.8 package pairing; gsplat 1.5.3 is pinned. SAM 2 code is pinned to `2b90b9f5ceec907a1c18123530e92e794ad901a4`; the reviewed Apache-2.0 Large checkpoint and AlexNet backbone are explicit downloads, SHA-256 pinned, cached in ignored `.watch/models/`, never in Git or default local-service images. SAM 3 is not used.

COLMAP 4.2.1 is compiled at `bd1fcf654d2dd8fefa1466999c190a246f83f4b9` as a separate executable. Its native dependencies include license obligations beyond COLMAP's BSD license; the Python worker does not import/link pycolmap. The external CLI supports global mapping, incremental fallback and model text conversion. COLMAP/ffmpeg/Blender source/distribution notices remain in the reconstruction image; no image publication is performed. CPU SIFT is the verified build; measured camera recovery is recorded in BENCHMARKS. This implements the reviewed camera algorithm through a different explicit external boundary, not an assumed pycolmap API.

Pillow 12.0.0 (MIT-CMU) supports CPU preparation. SciPy was removed after the Linux native audit found LGPL libquadmath in numerical wheels. The GPU runtime builds NumPy 2.5.4 from SHA-pinned source with internal C BLAS/LAPACK fallbacks; masks, warping and quaternion conversion use focused NumPy code. TorchMetrics 1.8.2 provides LPIPS without the original package's eager SciPy import. Verify actual process mappings, not only package license metadata. The fast environment stays free of torch/SAM/gsplat. GPU dependencies have a separate hash lock.

## Local verification

Branch: `codex/m1-reconstruction`, based on accepted/review-corrected M0 `2053b7d`. Commit `e9306f3` adds validated frame preparation and geometry (10 focused tests). Fast checks pass all 13 phases: TS16/Python49/Node7/SQL20 and 259 package versions. No generated fixture, capture, model or credential is committed.

The runtime image is `sha256:2c0af029170bf5435c67dfe85231853d158f98234a18d6da2500c325660e6577`, with source-input digest `a82c9c4cbf9979b86c58dfbacaed31b437e5821703875f6fd4c2ea665ac8a3f0`. Source-only layers rebuild independently; the final source check compares all 31 installed worker modules. SAM 2.1 Large is 898,083,611 bytes; AlexNet is 244,408,911 bytes. Both full SHA-256 values are pinned in `reconstruction/models.py` and retained in the ignored download manifest.

Native inventory passes 77 installed packages, actual NumPy SVD/process mappings and three OpenCV/torchvision binary dependency inventories. The source-built Linux NumPy generates exactly the existing 10,000 recolor/10,000 sweep JSON vectors: a regression check, not M2 acceptance. GPU/API doctor passes actual rasterization backward, MCMC state, SAM video API, COLMAP global command, Blender and all 16 mat markers on RTX 4090.

Real ingest fixtures pass rotation/display-matrix, VFR normalization, tagged PQ-to-SDR and ProRes MOV. Tagged PQ tests branch execution, not perceptual HDR accuracy. Glossy stress emits `W_SHINY`; its original whole-mask rejection was biased by boundary pixels and is not evidence about gloss. Interior recalibration scores that model at 23.946746 dB. No glossy v1 support is claimed. Synthetic quality, timings, memory, scale and limitations are in [BENCHMARKS.md](BENCHMARKS.md).

The first actual kill/restart restored all ten state groups exactly and differed from uninterrupted quality by 0.134160 dB, but its stricter final Python RNG comparison failed. An isolated actual GPU probe proved that gsplat's lazy extension loader consumes Python RNG. Load it before setting/restoring training state; training stage version 6 invalidates earlier models. The repeat recovery passes, as recorded below. Final fresh model-producing measurements and artifact checks pass; see BENCHMARKS. Preserve the first run as diagnostic evidence; do not pass it silently.

## Reviewed checkpoint recovery (before review fixes)

`node tools/reconstruction-resume.mjs shoe acceptance` exits 0. A uniquely named, label/command-ownership-checked normal CLI container is killed after step 5,100. The same command restarts from durable step 5,000; the checkpoint hash remains `bc6fe7e568b6bd595ec6e1ed75b78a3e8c6973cf22e049091a901eebc9168fe9` throughout recovery. It finishes step 7,000 with `resumed_from: 5000`.

The trainer checks exact restored-state digests for Gaussian parameters, all Adam states, exposure parameters/optimizer, MCMC strategy, CPU/CUDA/NumPy/Python RNG and schedule before the next iteration. All ten pass. Final CPU/CUDA/NumPy/Python RNG and schedule also match the uninterrupted run. Final training-model SAM-mask PSNR is 21.233731 / 21.205623 dB, absolute delta 0.028108 dB, below the comparison tolerance 0.25 dB. This comparison is before cleanup, not the independent foreground reconstruction gate. CUDA atomic reductions produce different final parameters; no bitwise final-model equality is claimed.

Baked image: `sha256:37f9514103cafcd77d10bcef7d148f4c9a39833128bcb0f7604ca8bf0bcc1f47`. Evidence is ignored `.watch/m1/resume-shoe-1b512900-e4a8-473d-8dba-b00b45cb1dff/evidence.json`, including the ten digests, final parameter differences, per-frame metrics, logs and unchanged checkpoint assertion. The failed pre-fix trial remains separately preserved under `resume-shoe-3e02e155-f1a3-4078-a4a0-b510ec808e74`; it is not counted as a pass.

## Reproduction

Run from repository root with Docker Linux containers and the RTX 4090 available:

```sh
just check
just m1-image
just m1-models
just m1-doctor
just m1-licenses
node tools/reconstruction.mjs capture-mat --out /runs/mat
node tools/reconstruction.mjs synth-mat shoe
node tools/reconstruction.mjs synth-mat bottle
node tools/reconstruction-benchmark.mjs shoe acceptance-review
node tools/reconstruction-benchmark.mjs bottle acceptance-review
node tools/reconstruction.mjs evaluate-synthetic --run /runs/acceptance-review/shoe --fixture /runs/synth-mat/shoe --out /runs/acceptance-review-evaluation/shoe
node tools/reconstruction.mjs evaluate-synthetic --run /runs/acceptance-review/bottle --fixture /runs/synth-mat/bottle --out /runs/acceptance-review-evaluation/bottle
node tools/reconstruction.mjs artifacts /runs/acceptance-review/shoe
node tools/reconstruction.mjs artifacts /runs/acceptance-review/bottle
node tools/reconstruction-resume.mjs shoe acceptance-review
just m1-video-check
node tools/reconstruction.mjs synth-glossy bottle
node tools/reconstruction-glossy.mjs
just m1-quality
node tools/reconstruction-source-check.mjs
```

Use fresh output directories for full timings. Synthetic generators preserve existing capture videos; `encode-synth-mat` can fill a missing encoded stream. Initial CUDA JIT is extra work, excluded from warm-cache measurements. Commands mount only ignored run/model caches, publish no ports and disable network after explicit downloads. Verification scripts receive a separate read-only mount; acceptance reconstruction never uses a source overlay. The M0 readiness service still executes no queued captures.

Current retained evidence: ignored `.watch/m1-review-check.log`, `m1-review-licenses.log`, `m1-review-doctor.log`, `m1-review-video-input-check.log`, `m1-review-benchmark-{shoe,bottle}.log`, `m1-review-evaluate-{shoe,bottle}.log`, `m1-review-artifacts-{shoe,bottle}.log`, `m1-review-quality-calibration.log`, `m1-review-resume.log`, `.watch/m1/benchmarks/`, `.watch/m1/acceptance-review/`, `.watch/m1/acceptance-review-evaluation/`, `.watch/m1/quality-calibration/evidence.json`, and `.watch/m1/glossy-warning-evidence.json`. Prior reviewed logs and outputs are retained separately. Evaluation files include video, foreground, model, final-state and optimization-checkpoint hashes.

## Remaining intervention and next boundary

A local real sneaker MP4 or MOV filmed on the printed A4 mat remains required. Film continuously for 15–180 seconds at 1080p or higher with steady lighting and two orbit elevations. Print at 100%, measure the 50 mm bar, and keep at least two full markers visible. Copy into ignored `.watch/m1/input/`, run the normal process command, inspect quality, and record marker recovery, timings and artifacts. See the [Objectron diagnostics and print checks](BENCHMARKS.md) for the separate local evidence.

`standard`/`high`, 8 GB compatibility and M2/full DyeBench novel-camera/part/recolor gates remain unverified. M1's holdout is an optimization holdout; SfM and sparse initialization still use selected views. The next bounded phase, after M1 acceptance and review fixes, is M2 synthetic part/recolor evaluation and material/part lifting. No M2 work starts while M1 remains blocked.

## Reviewed artifact and cache verification (before review fixes)

Shoe: 47,116 vertices, 11,120,852 PLY bytes, parameter error 0.0, RGB error 0.0.

Bottle: 41,348 vertices, 9,759,604 PLY bytes, parameter error 0.0, RGB error 0.0.

Both independent foreground evaluations exceed 28 dB on the corrected baked image. Both normal full commands exit 0 on their completed outputs. All fourteen stages skip with zero current-attempt stage times; both model hashes remain unchanged. Results are in ignored `.watch/m1/cached-verification.json`.

Repeat the cached normal entry points directly:

```sh
node tools/reconstruction.mjs process --video /runs/synth-mat/shoe/capture.mp4 --profile draft --out /runs/acceptance-review/shoe
node tools/reconstruction.mjs process --video /runs/synth-mat/bottle/capture.mp4 --profile draft --out /runs/acceptance-review/bottle
```

Check `scene_meta.json`: each of seven stages has `skipped: true` and `seconds_this_attempt: 0`; the model SHA-256 matches BENCHMARKS. No successful runtime execution on Ampere/Blackwell, or 8 GB capacity, is inferred from this Ada-only build and measurement.

## Current review-fix verification

All achievable local review-fix checks pass: 13 fast phases (TS16/Python49/Node7/SQL20, 259 package versions), 77-package/native inventory, 31-module baked-source comparison, actual GPU/API/mat-marker doctor, five input-format cases including tagged 4K, two fresh independent synthetic evaluations and zero-error PLY round-trips, three-model interior-quality calibration with bad controls, cache persistence, and repeat actual mid-training kill/restart. Image `sha256:c926b916d1dccced2f7d94e3add5df7232c22eb275f99e5a1e59c2d82a16d29a`. New whole-mask PSNR remains diagnostic; runtime quality uses an eroded interior and the unchanged 20 dB threshold. Material warning is separate. See the current-evidence table in BENCHMARKS for measurements and hashes.

Review fixes: `2cac0ca` (non-resumable restart), `e265a8b` (interior quality), `bdf6f5b` (timeout/fallback, anchored prompts, scale guidance and checks). Exact recovery evidence: `.watch/m1/resume-shoe-8f66b7f6-d701-4534-b280-d325e9cb024a/evidence.json`, with delta 0.080637 dB and all final RNG/schedule comparisons equal. Current cached proof is `.watch/m1/cached-review-verification.json`; preserve the reviewed evidence above as history.

Before accepting a real capture, inspect `normalize/refined_masks/seed*.png` and stored prompts for a touching hand or extra object. Record mat marker and corner counts and the fit residual. Plane-only normalization has no metric scale. `capture-mat` generates actual-size A4 and US Letter PDFs. The PDFs passed digital geometry and marker checks, and the physical print measurement is still required. The independent review closed after the recorded fixes. M1 acceptance, M2 work and merge remain gated on the printed-mat capture.
