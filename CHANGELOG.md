# Changelog

## Unreleased

- Open the site on Object Studio: rotate, recolor and pull apart a pocket radio, sneaker or bottle, then open the same object and color in Studio. Existing `?product=`, `?drop=` and `?c=` links still open the viewer directly. The bare address now shows the landing page, so bookmark `?product=sneaker` to go straight to Studio.
- Add the pocket radio to Studio and Share Drop. It is generated in the browser.
- Ask for a local `.ply` or `.spz` when arriving from "Open your splat". Files stay in the browser, and a reload asks for the file again.
- Keep the color named in a link on screen instead of auto-cycling away from it, and keep Terracotta in the address like every other color.
- Fix the blank viewer after switching between Share Drop and Studio.
- Ship the bundled libraries' license notices with the site as `licenses.md`.
- Upgrade GitHub Pages actions to Node 24 SHA-pinned releases (`configure-pages@v6.0.0`, `upload-pages-artifact@v5.0.0`, `deploy-pages@v5.0.1`), enforce commit-message and identity attribution hygiene in `.github/workflows/check.yml`, and remove the incompatible PyPI Dependabot `pip` check for CUDA-pinned `/services/worker/reconstruction`.
- Add Open Graph and Twitter summary card metadata with a 1280×640 social preview image to `@dyedrop/studio`, configure SwiftShader-safe CI browser verification with `/dyedrop/` subpath, `prefers-reduced-motion`, disabled-WebGL2 fallback, and FPS telemetry checks, and keep `.github/workflows/pages.yml` manual-only while the repository is private.
- Recover off-center product captures whose frame midpoint lands on a flat floor or table patch by checking 3D relief above the ground plane and re-seeding SAM 2 from above-plane sparse geometry, while failing fast when no single 3D product is present.
- Extend `capture-preflight.mjs` with `--out` and `--reconstruct` so verified preflight frames hand off into offline GPU reconstruction without re-running ingest or frame selection, and render `review.html` with held-out views, mask checks, warnings, scale status and failure guidance.
- Generate actual-size A4 and US Letter capture mat PDFs with a 50 mm print check. Recover scale from either marker layout.
- Give capture-specific guidance for limited camera views and unavailable scale. Keep those findings when a later stage fails and include the message and capture-guide section in failure reports.
- Prevent dilated background rims from deciding reconstruction quality; retain whole-mask diagnostics and calibrate the interior gate independently of material warnings.
- Map capture decode/time-limit failures to actionable errors, preserve mapper fallback, restrict refinement prompts to the connected product, and add print-scale guidance.

- Restart incomplete non-resumable stages with clean output directories; keep checkpoint recovery explicitly enabled for training.
- Validate capture codecs, duration, frame rate and resolution; normalize video and select sharp frames across its timeline.
- Add an offline reconstruction CLI with SAM 2 product masks, COLMAP camera recovery, capture-mat scale, gsplat training and cleaned Gaussian PLY export.
- Restore complete mid-training checkpoints and verify artifacts before skipping completed reconstruction stages; report measured quality, coverage and surface warnings.
- Add independent synthetic foreground evaluation, actual GPU benchmark commands and native dependency checks in a separate optional reconstruction image.
- Add local development foundations: shared generated contracts, database schema and workspace isolation, worker readiness, web shell, repeatable checks and CI configuration.
- Define stable poll identities, expiring credit lots with idempotent refunds, and profile-compatible job claims.
- Add deterministic TypeScript/Python recolor and dye-sweep parity fixtures with 10,000 vectors each; retain the procedural studio as a preview prototype.
- Preserve matching incomplete stage work and verify completed artifacts before skipping stages.
- Make packaged worker startup independent of repository paths and explicitly constrain Supabase's published ports to loopback on Docker Desktop.
- Bootstrap database dependencies before loading them so `make dev` works from a checkout without `node_modules`.
- Use the current RTX 4090 development host for M0 GPU acceptance and future self-hosted GPU CI; retain 8 GB hardware as an optional compatibility target.
- Run milestone validation locally and make GitHub workflows manual-only while Actions has no budget; permit checked local merges without PRs.
- Prevent anonymous enumeration of unlisted Drops, narrow worker database writes, close migration default grants, and enforce privileged credit mutations with safe refunded-job handling.
- Detect project secrets and oversized/generated artifacts before commits; clean up SQL fixture databases and stream stage-artifact hashing.
