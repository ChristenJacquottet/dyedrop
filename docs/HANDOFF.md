# Ownership and handoff

Use a dedicated feature branch for each milestone or release. Stage explicit paths and review the staged diff before committing. Install local git hooks with `just hooks` if desired. The repository guard blocks editor settings, secrets, and generated captures/weights/media outside explicitly bounded demo assets.

Shared schemas own cross-language contracts. Update source schemas, run `just codegen`, and verify freshness. Coordinate changes to schema, migration, color-math and stage interfaces before dependent work relies on them.

For each milestone, complete the code and local acceptance checks, then run an independent review of that revision. Address actionable findings, record dispositions, and rerun checks affected by the fixes before merging. Review findings and measurements must distinguish observed behavior from assumptions.

A handoff note should name the exact branch/commit, accepted milestone and unchecked gates; provide commands and measured results; identify open decisions and the smallest intervention; and state a bounded next task. Local fixture tests, real container checks, GPU measurements and remote CI are different evidence classes.

The optional watch server reads local event data and retained prototype task metadata. Mark sample records `sample: true`; they are excluded from measured charts. Keep events and screenshots under ignored `.watch/`.

M0 is accepted; see `docs/M0-ACCEPTANCE.md`. `.github/workflows/check.yml` runs the fast CPU checks and browser suite on `push` and `pull_request`, while the full Docker/Supabase `stack` job remains manual (`workflow_dispatch`).

## M1 local validation handoff

See [M1 acceptance](M1-ACCEPTANCE.md) and [measured results](BENCHMARKS.md). The outstanding physical-scale acceptance gate is a single real sneaker filmed with the printed A4 mat.

| Workflow job                             | Local equivalent                                                                                                                                                                                                            |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CI `check`                               | `node tools/install.mjs`, `pnpm exec just check`, `pnpm exec just browser`. The browser recipe builds the production web and studio apps and tests desktop/mobile viewports. `CI=1` selects the installed managed Chromium. |
| CI `stack`                               | `make dev`, then `pnpm exec just integration` against the loopback stack.                                                                                                                                                   |
| Worker GPU acceptance `worker-container` | `pnpm exec just gpu` on a CUDA-capable GPU host with the stack up. M1 additionally uses the baked reconstruction image, `pnpm exec just m1-doctor`, the packaged worker CLI and artifact verification.                      |

Run from the exact candidate checkout. Windows with Linux Docker containers covers local startup, app builds and runtime smoke. Hosted Ubuntu runner setup and GitHub checks verify Linux execution independently.
