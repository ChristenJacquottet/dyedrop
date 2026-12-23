# Dyedrop contributor guide

Read `SPEC.md`, existing decisions, and nearby code before editing. Build in the milestone order in §17 and verify each milestone against its acceptance criteria.

## Design and organization

- Follow [Pi’s philosophy](https://github.com/earendil-works/pi/tree/main/packages/coding-agent#philosophy). Keep the core small and compose focused capabilities through explicit interfaces.
- Prefer readable functions, descriptive domain names, and explicit data flow. Give each module one clear responsibility. Extract abstractions for real shared behavior or external boundaries and avoid speculative frameworks.
- Follow the spec’s repository layout as working code arrives. Keep web interaction, durable jobs, reconstruction, rendering, and billing clearly separated. Shared schemas own contracts, and the TypeScript and Python color engines must satisfy the specified parity checks.
- Deliver complete vertical slices. Record consequential decisions in `docs/DECISIONS.md` and actual measurements in `docs/BENCHMARKS.md`. Keep fixture results, GPU measurements, and live verification clearly identified.
- Verify upstream APIs and licenses before adding dependencies, following §15.2. Keep secrets, uploaded captures, model weights, and generated media out of Git.

## Efficient verification

- Use a `justfile` for repeatable commands as tooling is added. Keep `just check` fast with formatting, lint, type checks, and focused tests. Preserve the spec’s documented entry points, including `make dev`, through shared scripts or wrappers.
- Test in proportion to risk. Cover changed behavior, meaningful failures, and regressions. Keep expensive GPU, browser, integration, and benchmark suites in separate recipes and run them when the change or milestone requires them.
- Avoid redundant tests and tests that mirror implementation. Verify persisted behavior and generated artifacts through normal entry points. Report what ran, the measured results, and any blocked or untested gates.

## Git and changelog hygiene

- Use branch prefixes (`codex/<short-task>`, `claude/<short-task>`, `gemini/<short-task>`, `feature/<short-task>`) as the only place to identify the contributing tool or agent.
- Omit AI/agent self-attribution from commit authors, committers, commit messages, pull requests, changelogs, and project output. Never add AI co-author or `Signed-off-by:` trailers, model credits (Claude, Codex, Gemini, Antigravity), generated-by footers, or agent session links or IDs, including `Claude-Session`. Use the configured Git author identity. Preserve required upstream licenses and human contributor credits.
- Make small, coherent Conventional Commits. Review the staged diff, run relevant checks and `git diff --cached --check`, and stage only intended files. Inspect actual commit messages before pushing and correct attribution or session metadata in your own unpublished commits.
- Keep meaningful behavior changes, fixes, and breaking changes in `CHANGELOG.md` under `Unreleased`. Describe user impact and avoid entries for every internal edit.
- After a confirmed merge, sync the default branch, prune stale refs, and safely remove merged task branches locally and remotely. Preserve protected branches, active worktrees, and unmerged work. Never force-delete to bypass uncertainty or rewrite shared history without authorization.
