# M0 acceptance and continuation

Status: **M0 accepted on 2026-11-11** under the user's local-validation policy. Initial acceptance was verified at `72dd2ed`; the single independent review and subsequent corrections are recorded in [REVIEWS.md](REVIEWS.md). Current checks include 16 TS, 15 Python and 7 tooling tests, 20 SQL assertions on fixture/live PostgreSQL, and real concurrent credit mutations. Restart persistence was separately verified. Remote CI is optional and unverified. No M1 implementation has started.

## Acceptance gates (SPEC §17)

- [x] `make dev` starts everything from a clean clone (`72dd2ed`, exit 0; no preinstalled checkout dependencies).
- [x] The reviewed revision passes local `just check`, `just browser` and `just integration` (`72dd2ed`, each exit 0; user's 2026-11-11 budget decision).
- [x] `nvidia-smi` works inside the worker container on the current RTX 4090 (`just gpu`, exit 0). The user corrected the old development-machine assumption on 2026-11-11; see [DECISIONS.md](DECISIONS.md).

None of these gates is weakened or replaced by configuration validation, CPU fixtures, a procedural preview, host `nvidia-smi`, or results from another GPU.

## Deliverables and evidence

| Requirement                 | Implementation                                                                                | Verification / outstanding gate                                                                                                                                                          |
| --------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo                    | pnpm TypeScript workspaces; uv Python 3.12                                                    | Fresh local clone of `73e177e`: literal `make dev`, all 13 check phases, live integration and desktop/mobile browser smoke pass; working tree remains clean.                             |
| Shared schema/codegen       | JSON Schema → TS + Pydantic; shared errors                                                    | Freshness check passes; both languages consume fixtures. Runtime job union and profile agreement covered.                                                                                |
| Color parity                | Seeded 10,000 recolor + 10,000 sweep vectors                                                  | Both implementations pass; errors and commands in [BENCHMARKS.md](BENCHMARKS.md). This is not the complete M2 gate.                                                                      |
| Stage durability            | Input/version/full-profile fingerprints, output hashes, matching partial preservation         | Unit regressions pass. No trainer exists; mid-training resume remains M1.                                                                                                                |
| Database migrations         | 16 RLS-enabled tables, privileged credit functions, restricted worker grants                  | Applied to fresh live Supabase; 12 live assertions pass as well as the CPU fixture. Python driver claims distinct compatible jobs with overlapping locks.                                |
| Local services              | Supabase CLI plus Compose MinIO/web/worker                                                    | Builds and starts; all configured health checks pass, web readiness reports DB/Auth/worker ready, worker reports DB/storage ready; all 9 containers publish only loopback ports.         |
| Worker/GPU configuration    | Digest-pinned CUDA 12.8.1 image; separate GPU overlay                                         | `just gpu` exits 0 in the real worker container on the current RTX 4090 (24,564 MiB). User-directed hardware update recorded on 2026-11-11.                                              |
| Web/prototype               | Next shell; retained procedural point studio                                                  | Desktop/mobile browser smoke passes; screenshots inspected. No capture, Gaussian renderer, M4 or M5 acceptance claimed.                                                                  |
| Fast checks/guards          | `just check`, staged secret/artifact guard, commit-message hook, licenses                     | All pass in the working checkout and fresh clone. Deliberate generation drift is rejected. Hooks are opt-in and ran explicitly for task commits.                                         |
| CI                          | Commit-pinned Actions for fast/browser and stack checks; manual self-hosted GPU workflow      | Manual-only workflows retained; local fast/browser/integration suites are the required acceptance evidence under the user?s no-budget decision. Remote runs are unverified and optional. |
| License/security boundaries | Root Apache-2.0, notices, reviewed local MinIO exception; sharp omitted                       | 258 installed package versions pass; built image IDs and OS-package inventories recorded. MinIO source/module archives and licenses verified. No image redistribution audit claimed.     |
| Documentation               | Spec corrections, decisions, research, dependency inventory, benchmarks, README and changelog | Durable evidence distinguishes fixture, live, GPU and remote results.                                                                                                                    |

## Current blockers and smallest interventions

There are no remaining M0 blockers under the revised local acceptance policy. The full local suite passed before merge. GitHub Actions is manual-only and has not run; remote Linux execution remains unverified. Direct local fast-forward merge into `main` is authorized, without a PR. No push, deployment or public tunnel is requested.

The old 3060 Ti blocker was a stale specification assumption. The user confirmed the move to the current, more powerful machine on 2026-11-11. M0 now verifies this RTX 4090; it does not require access to the previous computer. No training performance or 8 GB compatibility result is inferred from that check.

Resolved blockers: the user reconnected to the Windows session and completed Docker setup; Docker Server 29.2.1 now responds. GNU make 4.4.1 is installed and the literal command succeeds. No Docker reset, volume deletion, global daemon or firewall change was needed.

The clean-checkout smoke used warm Docker image/build caches and existing project volumes, but no `node_modules`, Python environment or local configuration in that checkout. Initial startup had already applied the migration to a fresh database. A committed database row and private S3 object survived a full `make down` / `make dev` cycle; verification removed only those probe records. Starting a different checkout changes the shared stack's generated credentials, so rerun startup from the intended working checkout afterward.

## Reproduce and continue

```sh
node tools/install.mjs
pnpm exec just check
pnpm exec just browser
make dev
pnpm exec just integration
node tools/restart-smoke.mjs seed
make down
make dev
node tools/restart-smoke.mjs verify
pnpm exec just gpu
```

On a clean clone, `make dev` installs locked packages before loading the database client. It generates local credentials, never overwrites user-owned configuration, applies pending migrations, builds containers, creates private buckets and waits for health checks. `just integration` exercises live RLS/credit/vote/profile SQL assertions, the real Python driver's overlapping job claims, API dependency readiness, committed persistence, private object persistence/denial, and loopback bindings. The optional restart probe retains its recovery ID in ignored `.watch/restart-probe.json` until verification succeeds; a failed seed can be retried with that same ID. Keep these commands on an idle local stack.

Evidence was captured on 2026-11-11 UTC (2026-11-10 local). Ignored local logs include `.watch/m0-make-dev.log`, `.watch/m0-integration.log`, `.watch/m0-gpu-diagnostic.log`, `.watch/m0-required-gpu.log` and `.watch/audit/`; the clean clone path and adjacent startup/check/browser/integration logs are recorded in `.watch/audit/clean-startup-path.txt`. See [BENCHMARKS.md](BENCHMARKS.md) for measured counts, image IDs and scope.

After the user's hardware correction, `pnpm exec just gpu` passed again at 2026-11-11 15:32 UTC on the current RTX 4090; output is in ignored `.watch/m0-current-gpu.log`. The earlier required-GPU log preserves the superseded model-name rejection as historical evidence.

Final local acceptance rerun: fresh clone of `72dd2ed` with no installed checkout dependencies, followed by literal `make dev`, `pnpm exec just check`, `pnpm exec just browser`, `pnpm exec just integration` and `pnpm exec just gpu`; every command exits 0 and `git status --porcelain` is empty. All 13 fast-check phases pass (16 TS, 14 Python and 5 tooling tests, 12 SQL fixture assertions, 258 package-version license checks). Live integration independently passes 12 SQL assertions, driver locking/profile claims, readiness, persistence, private access denial and all 9 loopback container bindings. The clone path is in ignored `.watch/audit/local-acceptance-path.txt`, with adjacent `-start.log`, `-check.log`, `-browser.log`, `-integration.log` and `-gpu.log` files. Warm Docker caches/project volumes were reused; this does not claim a cold image download or remote Linux run.

## Reviewed local history

Implementation branch: `codex/finish-foundations`, based on `aa89487`. Integration uses an authorized local fast-forward into `main`; no commits were pushed. Other active worktrees remain untouched.

- `64c4929`: specification and acceptance corrections.
- `dbe180d`: shared contracts, color parity and durable stage foundations.
- `27d7c47`: retained procedural studio and sample-aware local dashboard.
- `6fdafa3`: local stack, migrations, checks, guards and CI configuration.
- `f2a626e`: writable container web output.
- `50fb472`: initial verification evidence and blockers.
- `612136a`: live-startup fixes, explicit loopback boundary and retained source/licenses.
- `73e177e`: clean-checkout dependency bootstrap.
- `68de4b4`: repeatable restart probe and clean-start CI coverage.
- `4042c08`: live verification evidence and external gates at that point.
- `5cdfdaf`: current RTX 4090 hardware decision and acceptance.
- `72dd2ed`: local-validation budget decision and manual-only workflows.

The final evidence update follows these commits. `git log --format=full aa89487..HEAD` shows the complete local history. Personal settings and inherited contributor-guide files remain outside these commits, unchanged from the audit hashes.

## Single-review verification

Review pass 1/1 found no M0 acceptance contradiction. Fixes were checked locally without a second review: `just check` passes all 13 phases (16 TS, 15 Python, 7 tooling tests; 20 SQL fixture checks and persistent close/reopen; 258 package-version licenses). Live integration passes the same 20 SQL checks plus actual overlapping debit/refund locks, native compatible job claims, readiness, storage access/persistence and nine loopback container bindings. Both migrations are applied to the existing Supabase stack; the fixture also applies the complete ordered migration chain from scratch. The `supabase_admin` platform role is outside the application migration path; tests exercise defaults for the actual application creator, `postgres`.

Post-fix fresh clone of `a9b7962` passed literal `make dev`, `just check`, `just integration` and `just gpu`, all exit 0, with clean Git status. Earlier clean-checkout browser results remain applicable because no frontend code changed in this review. A further root-checkout check run confirmed fixture tests clean up temporary databases after completion.

The bounded next task is M1's `draft` reconstruction CLI through cleanup, two synthetic captures, one user-supplied sneaker capture and real training checkpoint resume. Start that as a new task; the foundations assignment does not include it. Current profile numbers are estimates; do not carry prototype/fixture results into M1 quality claims.
