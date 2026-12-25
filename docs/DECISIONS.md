# Decisions

## 2026-11-10 — Acceptance order and inherited prototypes

Accept M0 before starting M1. Keep the existing procedural studio, color engine and stage runner as foundation prototypes. Their tests do not establish reconstruction, Gaussian rendering, training resume, phone performance or later milestone acceptance. One implementation agent owns this assignment; no swarm scheduler or task-card framework is required.

## 2026-11-10 — Separate poll and analytics identities

Daily analytics hashes cannot enforce a lifetime poll limit. A poll uses a random browser token in first-party localStorage and a stable per-Drop server HMAC. Its unique database key survives day boundaries. Analytics retains an independently rotated daily hash. Clearing storage or switching browsers can evade the anonymous limit; the product must describe that limit accurately. No raw IPs, cookies or poll-secret rotation during an active poll without migration. The endpoint and token flow are M6 work; M0 establishes the schema and cross-day UPSERT contract.

## 2026-11-10 — Credit lots and refunds across expiry

A single balance cannot represent expiring grants and purchased credits. Use lots plus a per-lot ledger. Lock the workspace during credit mutations; use business keys for grants and unique per-job debits/refunds. Spend expiring monthly lots first. Restore unexpired lots; create a non-expiring replacement linked to an expired source lot when refunding after expiry. This preserves the promised refund. The API must insert a capture job and debit in one transaction. Annual paid periods still grant monthly expiring lots through a scheduler, using the same credit-period business key as invoice handling; Free signup-day anchors clamp short months without drifting. M0 provides the database primitives; Stripe webhooks and product-limit enforcement remain M7.

## 2026-11-10 — Exact worker-profile compatibility

Every job has a required profile. Claims filter by both queue and an explicit accepted profile set before priority ordering and `SKIP LOCKED`. Captures match their requested profile; downstream jobs match the effective source-model profile. Enqueue checks that relationship. A high-capacity worker explicitly lists every accepted profile; hardware capacity is not implicit compatibility. The M0 health process executes no capture jobs.

## 2026-11-10 — Completed stages versus mid-stage resume

Completion requires matching stage/version/full-profile/input fingerprints and artifact content hashes. Matching incomplete directories are retained; changed inputs invalidate them and downstream work. This preserves a future trainer's checkpoints without implementing training. M1 must separately prove recovery of model, optimizer, schedule and RNG state after a real mid-training kill.

## 2026-11-10 — Local stack boundary

Supabase CLI 3.1.0 manages Postgres, Auth, Realtime, gateway and local mail; Compose manages MinIO, the Next web shell and the worker readiness process on their shared local network. Unused Supabase Storage, Studio, Edge and analytics services are excluded. SQL migrations are canonical; no Drizzle migration layer is needed in M0. Require explicit loopback host bindings; the bridge default alone proved insufficient on Docker Desktop (see live-startup corrections below). Credentials are generated into ignored `infra/.env.local`; existing user-owned files are preserved. `make dev` and `just dev` call the same Node entry point. Production integration credentials are not needed.

## 2026-11-10 — Database access and roles

Use MIT `pg` for TypeScript and BSD-3-Clause `pg8000` for Python. The originally named psycopg library is LGPL and would violate the current no-linked-LGPL policy. Keep database access behind a small module so a later reviewed choice can replace it. The worker uses a dedicated role with explicit grants; browser members cannot mutate billing, memberships, job status or credit primitives. Supabase's service role is server-only. M0 health uses a read-only local web role; M4 still needs the full authenticated API.

## 2026-11-10 — Model and viewer choices remain conditional

SAM 2 is the default candidate. SAM 3 is an explicit optional download, subject to its custom license and gated checkpoint access, never a bootstrap dependency. COLMAP/pycolmap 4.2.1 and gsplat v1.5.3 are reviewed M1 candidates; Spark 2.4.0 is an M4 candidate. None is installed or benchmarked by M0. See [RESEARCH.md](RESEARCH.md) for upstream evidence and remaining runtime checks.

## 2026-11-10 — MinIO local-development exception

The original specification required MinIO while prohibiting AGPL. The user delegated the decision ("use your best judgment"). Permit only the unmodified, separate local-development service, bound to loopback. Production remains R2. Current upstream is source-only and unmaintained, so build pinned source commit `7aac2a2c5b7c882e68c1ce017d8256be2feea27f`, retain its source archive and license inside the image, and preserve dependency notices. This is a project policy exception, not a general legal conclusion about service boundaries. No production deployment, redistribution or MinIO source changes are authorized by this decision.

## 2026-11-10 — Dependency policy and notices

Pin direct versions and lock transitive resolution. Combine legacy `license-checker` with pnpm's transitive inventory: the former alone misses pnpm symlink dependencies. Scan the whole uv development environment, including code generation, with `pip-licenses --with-system` so the scanner's own dependencies are included. Normalize vague metadata only for reviewed exact versions; unknown licenses fail closed. Permit the reviewed permissive Python-2.0/PSF-2.0, PostgreSQL, 0BSD and MIT-0 texts with notices retained. The listed CC-BY browser/license datasets are narrow attribution exceptions with upstream notices retained. Exclude Next's optional sharp binaries because they link LGPL libvips; image optimization remains disabled. See [DEPENDENCIES.md](DEPENDENCIES.md).

## 2026-11-10 — License for project source

Use Apache-2.0, matching the inherited package manifests, with the upstream license text in the root. Third-party notices and licenses remain separate. This does not relicense external tools, model weights, captures or assets.

## 2026-11-10 — Evidence classes

CPU color vectors, PostgreSQL WASM fixtures with mocked Auth, browser prototype checks, live Supabase checks and GPU measurements are distinct. The sample dashboard run is not a benchmark. Remote CI is green only after an observed successful run for the reviewed revision. The original 3060 Ti hardware target was superseded by the user's current-machine correction below.

## 2026-11-10 — Live-startup corrections

The first real build exposed a worker CLI assumption that its installed source always has the monorepo directory depth. Find the repository by its schema marker when available; packaged health/storage commands work independently of it.

On Docker Desktop 29.2.1, Supabase CLI 3.1.0 omitted the host IP in published-port requests, and the configured bridge default did not constrain the observed bindings. Stop the affected project services while preserving volumes. Startup now relays only that CLI invocation through a temporary OS-local named pipe (Windows) or private Unix socket, assigning an explicit loopback IP before Docker creates any published port. No TCP Docker API listener, global daemon change or firewall change is introduced. Actual live integration verifies every project binding. The temporary relay is removed when the CLI exits.

Supabase's local `postgres` administrator can administer the worker role but defaults to `SET FALSE`. Live SQL probes enable impersonation only inside their rollback-only transaction; integration verifies the original membership setting is restored. This does not grant the worker additional application privileges. Separate live Python connections verify the actual worker login, permissions and overlapping `SKIP LOCKED` claims.

Record successful base-image digests in Dockerfiles. Retain MinIO's module source/license archive and Go license alongside its own source and license in the local image. GNU make 4.4.1 was installed as a separate GPL development tool through the verified portable WinGet package.

The first literal `make dev` from a clean checkout exposed a static database-client import before dependency bootstrap. Load that client only after the locked install completes; an already-installed checkout cannot validate this path.

## 2026-11-11 — Current development GPU

The user confirmed that this assignment has moved from the old RTX 3060 Ti machine to the more powerful current computer. LLM-PC exposes an RTX 4090 with 24,564 MiB inside the actual worker container. Update the M0 hardware target, GPU command, self-hosted workflow label and development/CI assumptions to that RTX 4090. This is a user-directed hardware change, not evidence of performance on a 3060 Ti. Keep 8 GB `draft` support as an optional future compatibility target; no 8 GB result is claimed. Reconstruction, training memory and throughput remain unmeasured. The remote CI gate at that point was subsequently replaced by the local-validation decision below.

## 2026-11-11 — Local validation and direct merges

The user has no GitHub Actions budget and requested local testing with direct merges into `main`, without PRs. Replace the observed remote-CI requirement for M0 with observed `just check`, `just browser` and `just integration` runs, retaining clean-checkout `make dev` and actual worker-container GPU verification. Keep GitHub workflows manual-only so pushes cannot start automatic jobs. Remote Linux execution remains unverified and is not claimed as passed. Make reviewed local Conventional Commits and merge locally only after the required checks pass. This does not authorize a remote push or starting M1 as part of the foundations assignment.

## 2026-11-11 — One review pass per milestone

The user requested the existing project reviewer to review each completed stage while a single implementation owner continues to own the work. Use one consolidated, read-only review per milestone, then fix actionable findings and verify the changes locally before moving on. No repeated review loop, additional implementation workers or custom coordination framework is required. Begin with the completed M0 foundations; keep later reviews scoped to their milestone acceptance contracts.

## 2026-11-11 — M0 review hardening

Keep applied migration history intact and add `20261111000000_review_hardening.sql`. Anonymous listing includes published public Drops only; unlisted lookup is an exact-slug server boundary in M6. The worker can update execution columns and product scene/status/error fields, but cannot enqueue, transfer ownership, publish, delete tenant data or execute billing. An authenticated result endpoint in the future worker/web slice validates claims and performs terminal refunds through server-only functions. Refunded jobs cannot be debited or claimed again. Credit grants reserve the `refund:` namespace; ledger reasons are constrained; service-role direct credit/ledger mutations are revoked. Account/workspace deletion still follows the existing cascade contract; any legally required billing retention must be decided explicitly with M7/M8 before real billing.

Close default grants for the application migration creator (`postgres`) and test new tables, sequences and functions, plus a catalog allowlist for existing browser grants. Upstream `supabase_admin` is a trusted platform administrator, not the application migration role; its defaults are not modified by an application login that cannot administer that role. PostgreSQL's global PUBLIC function-execute default must be revoked globally because schema-level revokes cannot cancel it ([official documentation](https://www.postgresql.org/docs/current/sql-alterdefaultprivileges.html), checked 2026-11-11). Each new function grants only its intended callers explicitly.

Expand the commit guard to project credential formats, generated/model/archive extensions and bounded file sizes (2 MiB normally; 4 MiB for the reviewed parity fixture). Allow legitimate technical references to tool filenames in commit subjects, while rejecting co-author trailers and generated-agent footers; no automatic co-author allowlist is configured. SQL fixtures clean up their own verified temporary database directory after close/reopen checks. Stream artifact hashing so future large checkpoints are not loaded into memory merely to verify completion.

## 2026-11-11 — Reconstruction dependencies and process boundaries

Keep the optional M1 GPU image separate from M0 readiness and fast CPU checks. Pin CUDA 12.8.1, torch 2.8.0/torchvision 0.23.0, gsplat 1.5.3, SAM 2 source/checkpoint, COLMAP 4.2.1 and minimal OpenCV 4.12.0. GPU Python dependencies have a distinct hash lock; Pillow is also locked in the CPU environment. Check installed notices, including metadata normalization and the missing ANTLR sdist notice. Inventory exact NVIDIA runtime versions separately; retain their original terms, not an invented permissive license. Preserve compiler-runtime exceptions narrowly. Sources and API/license evidence are in [RESEARCH.md](RESEARCH.md).

The deeper Linux audit found libquadmath loaded from the NumPy/SciPy wheels, despite their root BSD metadata. Reject that in-process linkage. Remove SciPy and use focused NumPy morphology, nearest-neighbor mask warping and quaternion conversion; select the pinned TorchMetrics LPIPS implementation rather than the original package's eager SciPy import. Build NumPy 2.5.4 from its SHA-pinned source using internal C BLAS/LAPACK fallbacks. Verify actual process mappings and native dependencies after loading the worker's numerical/metric stack. The Windows CPU wheel uses a different compiler/runtime graph; its observed PE imports have no libquadmath dependency. Early wheel-based GPU runs remain diagnostic, not final dependency acceptance.

COLMAP's root BSD license does not describe all linked native dependencies. Run COLMAP as a separate executable and parse its documented TXT camera/image/point model; do not import pycolmap. This changes an implementation boundary, not the reconstruction gates. Disable optional CGAL/LSD/ONNX/GUI and initially use CPU SIFT. Source-built OpenCV supports marker detection only, with video-codec integrations disabled. ffmpeg and Blender remain separate programs. No images are published or distributed by this phase.

## 2026-11-11 — Segmentation completeness and independent evaluation

Center-point SAM inference can select a semantic subpart. Early synthetic trials omitted a shoe sole/heel or a bottle label despite passing area checks. Bootstrap from center-point and framing-box candidates, reject background patches, then use triangulated above-ground observations to prompt independent SAM parts at timeline keyframes. Union those inferred masks with the bootstrap product before video propagation. Ground truth never supplies inference prompts, masks or poses. Store actual prompts and conditioning frames for diagnosis. Preserve area and camera gates.

Synthetic acceptance uses Blender object-index foreground masks, aligned through the same video frame indices and camera undistortion as input images. Compare renders to held-out video RGB, with no exposure fitting at evaluation. Report SAM-mask diagnostics separately; dilation can include table pixels and is not an independent foreground gate. Require completed-run status plus matching video/model hashes, and record model/training/foreground hashes in evaluation output. Earlier rejected trials remain ignored experiment evidence, not accepted measurements.

## 2026-11-11 — Mat scale and checkpoint evidence

Define one A4 portrait layout, `dyedrop-a4-v1`, with DICT_5X5_100 IDs 0–15, 25 mm markers and a 120 mm central texture. Generate printable SVG and offline texture from the same coordinates. Triangulate marker corners through recovered camera rays, robustly fit a proper metric similarity, and require multiple markers/eight consistent corners. Reject inconsistent layouts and fall back to the observed background plane when reliable marker recovery is unavailable. Keep metric scale separately while normalizing the product to radius one.

Training checkpoints atomically retain model tensors, every Adam state, exposure parameters/optimizer, MCMC state, schedule, CPU/CUDA/NumPy/Python RNG and configuration. Restart verifies actual restored-state digests against the loaded checkpoint before the next step. Acceptance additionally requires a real SIGKILL of an owned normal CLI container and comparison with an uninterrupted run; checkpoint-file presence alone is insufficient. GPU atomic reductions may prevent bitwise final-model equality; measure resulting differences explicitly.

The first real recovery trial exposed process setup after restoration: gsplat's pinned lazy CUDA extension loader consumes Python RNG. An isolated GPU probe reproduced that mutation. Load the extension before training seeds/restores RNG, and bump the training stage version so existing models are invalidated. Keep exact restored-state checks and final RNG/schedule comparison; do not waive a mismatch as numerical nondeterminism without investigating it.

## 2026-11-11 — Final reconstruction quality controls

Use SAM 2.1 Large on the current RTX 4090 after Tiny lost a bottle label across an occlusion. Detect mat-marker regions as known background and reject seed candidates covering them. Sparse above-ground part observations, including already-visible interiors, condition SAM every five selected frames, within the pinned seven-frame memory. Bootstrap masks remain diagnostic; final refined and undistorted masks must still satisfy the unchanged 3–80% area / 80% valid-frame gate before training.

Filter low-parallax/high-error sparse observations and below-plane/isolated far product points before deriving normalization. Estimate footprint center from projected bounds, rather than feature density. Keep every tenth camera out of optimization and exclude its near-identical training poses; one repeated shoe frame was found after frame-rate normalization. SfM still uses all selected views for camera recovery and sparse initialization. No synthetic masks, materials or poses enter reconstruction.

Apply the same product cuts again after fine-tuning. Keep the complete optimization state in `cleanup/trained.pt`; export and independently evaluate the pruned `cleanup/final.pt` model. Validate standard PLY fields and exact parameter/render round-trip. The initial 0.05 higher-SH/DC warning threshold is calibrated against two matte observations (0.0283/0.0420) and a glossy stress observation (0.0586), with limited scope; it is not a universal material classifier. The original glossy rejection was later found to be biased by mask-rim pixels; it is not evidence about gloss. The review correction below supersedes that interpretation.

## 2026-11-11 — M1 review quality and retry corrections

The single independent review found whole-SAM-mask PSNR dominated by table pixels in the dilated boundary. Preserve it as a diagnostic and score runtime quality on a fixed eroded interior, independent of predicted alpha. Erode at least 8 pixels, scaled at 8/1000 long-side pixels; fail clearly when no measurable interior remains. Keep the estimated 20 dB threshold after checking two matte models, the glossy warning model and deliberately missing/inverted-product controls. The independent >=28 dB synthetic foreground gate is unchanged. Gloss warnings and reconstruction quality are separate: the prior glossy model scores 23.946746 dB on its interior, so its old 19.167717 dB whole-mask rejection must not be presented as evidence of a gloss failure.

Make incomplete-stage preservation opt-in (`resumable`, default false). Only training opts in; SfM retries clear its partial database and model folders. A failed incremental mapper retains the best successful global candidates for correct component diagnostics. Scale transcode timeout by duration/resolution/HDR within 600–7200 seconds, bound ffmpeg threads, preserve partial timeout logs, map decode failures to video errors and route mapper timeouts through fallback.

Require refinement observations to belong to an above-ground sparse component anchored in the bootstrap product, with edges <=0.15 radii and total extent <=1.5 radii. This rejects detached nearby clutter while allowing connected missing semantic parts. It cannot separate a touching hand automatically: real-capture validation must inspect stored prompts and masks. Add the 50 mm print bar and wordmark, and place A4 beside a long product rather than requiring the shoe to fit inside it. The complete A4/Letter PDF kit remains outstanding; M1's actual-size SVG is printable.

## 2026-11-18 — Real-image diagnostics and capture guidance

Use the Objectron shoe test split under C-UDA 1.0 for local computational diagnostics. Keep original videos, annotations, diagnostic scripts, masks, models and renders under ignored `.watch/m1/`. Record the exact clip IDs and content hashes. The normal CLI enforces its duration gate. An isolated diagnostic harness uses original image frames and timings with the minimum duration bypassed. A second diagnostic also reduces the sampling budget to 56 frames. Objectron annotations describe motion and view diversity for evaluation and supply no worker inputs. The M1 real sneaker gate still requires the printed A4 capture, and M2 depends on accepted M1.

Surface missing metric scale when the worker can normalize with a background plane. Share warning and failure copy and capture-guide IDs through the existing code catalog. Assemble diagnostics from stages completed for the current invocation so early exit cannot attach an older scene's coverage or mat result.

Generate A4 and US Letter PDFs locally with the already-pinned Pillow 12.0.0. Its PDF writer sets page geometry from per-axis DPI, and the existing marker drawing supplies the artifact. Preserve A4 coordinates and marker IDs. Move Letter's end rows inward and use a distinct set of IDs so the worker can recover the intended format with the same corner and residual gates. A capture uses one mat. If both layouts independently fit, the worker uses the background-plane fallback and reports unavailable scale. Verify PDF renders and projected corner recovery separately from the still-required physical ruler check. [Pinned Pillow PDF implementation](https://github.com/python-pillow/Pillow/blob/12.0.0/src/PIL/PdfImagePlugin.py)

## 2026-11-19 — 3D ground-plane relief verification and preflight handoff

Inspecting the failed `shoe/batch-30/39` diagnostic (`E_TRAIN_DIVERGED`, 12.121 dB) showed that the image midpoint on its sharpest frame landed on a terrazzo floor tile below the off-center sneaker. Bootstrap SAM segmented that single flat tile, normalization expanded across adjacent floor noise to four tiles, and cleanup sliced the coplanar model at `y = -0.01`. The same geometry arises whenever a long sneaker sits beside an A4 mat so both product and markers stay framed.

Keep the existing bootstrap-anchored refinement path unchanged whenever bootstrap sparse points stand clearly above the recovered mat or RANSAC ground plane (90th-percentile height >= 8% of normalized product radius, >= 1.5% of camera orbit radius, and >= 4.5x MAD ground-plane noise). Allow diagnostic bootstrap (`require_valid=False`) to record unseeded empty masks instead of aborting before SfM when the midpoint hits open background. When bootstrap points are empty or coplanar with the ground, cluster parallax-verified, interior-framed above-plane sparse points in 3D, reject empty scenes or multiple disjoint side-by-side objects with `E_MASK_FAILED` before GPU training, and otherwise re-seed SAM 2 from the 3D product projections while rejecting candidate masks that cover verified ground-plane observations.

Scope the SAM 2 checkpoint digest to `masks` and downstream stages rather than `ingest` and `frames`, so CPU-only `capture-preflight.mjs` (`--until frames`, without `/models`) hands off into offline GPU `--reconstruct` in the same owned directory and skips completed `ingest` and `frames` after artifact-hash verification. Render `review.html` for partial, ready and failed runs with held-out views, seed-mask inspection, stage reuse timings, warnings and an explicit scope note keeping physical printed-A4-mat validation open.

## 2026-12-01 — Public v0.1 viewer-first release pivot, Spark 2.4.0 renderer, and bounded demo-asset allowlist

Amend `SPEC.md` §0 item 1 milestone execution ordering, supersede the `2026-11-11 — Local validation and direct merges` manual-only CI restriction for public-release checks, and extend `2026-11-11 — Current development GPU` with a multi-architecture CUDA build target for the public `v0.1` open-source release. Visitors can experience real interactive 3D Gaussian Splat recoloring, liquid dye sweeps, shareable `?drop=...` views, and `.ply`/`.spz` import in any modern browser without CUDA or a backend server, while hosted SaaS plumbing (M4–M8 Auth, Stripe billing, cloud uploads, email) remains deferred. This does **not** waive open acceptance gates: M1 physical printed-A4-mat real-sneaker capture remains open, and M2 full GPU FlashSplat transmittance×alpha lifting (`SPEC.md §10.2.8`) and 16-view projected-area decimation (`SPEC.md §10.2.9`) remain open behind held-out mIoU ≥ 0.75, leakage ≤ 1.5, and logo SSIM ≥ 0.97 gates.

- **Preview part lifting & decimation identities:** CPU-runnable preview modules are versioned explicitly as `preview_depth_projection_v1` (`parts.py`) and `scale_proxy_decimation_v1` (`spz.py`). Binary part sidecars use DDPL v2 with a mandatory trailing lock bitset that fails closed on truncation or length mismatch so locked logos can never silently decode as unlocked.
- **Browser 3DGS renderer:** Adopt `@sparkjsdev/spark@2.4.0` (MIT, zero transitive runtime dependencies, compatible with `three@0.187.0` and Vite 8) behind `SparkSplatView`, updating per-splat colors in-place via `setPackedSplatRgb` and verifying Python-written Niantic SPZ v2 bundles directly against Spark's own `transcodeSpz`.
- **Bounded demo-asset guard exception:** Extend `tools/guard.mjs` with an exact path-and-size allowlist (`<= 2 MiB`) exclusively for the two approved rights-cleared procedural 3DGS demo bundles (`apps/studio/public/demos/{sneaker,bottle}/{splat.spz,splat.lite.spz,parts.bin,parts.lite.bin}`) and the approved README showcase GIF (`docs/assets/hero-dye-cycle.gif`). All other media, arbitrary `.spz`/`.bin`/`.gif` files, model weights, captures, and `.claude/` settings remain blocked; bundled assets are labeled `Procedural 3DGS Demo` in both UI and docs.
- **CI and multi-architecture CUDA build target:** Supersede the 2026-11-11 manual-only CI policy for `.github/workflows/check.yml` by enabling `push` and `pull_request` (`just check` + `just browser`) while keeping `stack` and `gpu.yml` strictly manual (`workflow_dispatch`, never attaching self-hosted GPU runners to public PRs). Extend the 2026-11-11 GPU target by parameterizing `TORCH_CUDA_ARCH_LIST` in `Dockerfile.reconstruction-base` to `"7.5;8.0;8.6;8.9;9.0;12.0+PTX"` as a multi-arch build target while recording RTX 4090 (`sm_89`) as the only hardware-verified GPU target.

## 2026-12-24 — Object Studio is the front door of the static site

The owner approved the [Object Studio landing page](brainstorm/landing-page/README.md) for the published site. For that site it replaces the auto-cycling Drop hero described for `/` in `SPEC.md` §5.2. The hosted app's routes are unchanged.

- **One page, routed by query.** The landing page and Studio share `index.html`. Any of `product`, `drop`, `c`, `colorway`, `lite` or `import` opens Studio. Anything else opens the landing page. Published links keep their exact addresses without a redirect, and relative links work under `/dyedrop/`, the watch server's `/demo/` or a local server. Only the bare address changes meaning. `apps/studio/src/links.ts` owns this contract.
- **Two chunks.** The landing page draws its preview on a 2D canvas and never downloads the WebGL viewer. It reads the sneaker and bottle through Studio's own loader.
- **One radio.** `apps/studio/src/scene/radio.ts` generates the points for both the preview and Studio. Studio shows all 234,697 splats on every device; unlike the other demos, the radio has no lite tier yet.
- **Links hold their color.** A color named in a link stops auto-cycling, so the object someone chose is the one they see.
- **Fonts stay on Google Fonts.** The approved typefaces use OFL-1.1, which §15.2 does not allow as a package dependency. Loading them as Studio already loads Archivo leaves that policy unchanged.
