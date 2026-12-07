---
description: Lean — measured speed and dead-weight loop. Makes the app, its tests and its CI faster and lighter by measuring the real system, removing the biggest real cost one verifiable unit at a time, re-measuring, and recording numbers. Decides by what is best for users. Portable across Claude, Codex, and Gemini Antigravity.
---

# /lean — Measured Speed & Dead Weight

Use `/lean` to make something faster or smaller: the full unit-test run, PR CI, a page's download, startup or reopen time, or the amount of code nothing reaches. Also for the cleanup that work exposes: unused code, broken scripts, oversized files and test-state leaks. `/lean <target>` names one target; plain `/lean` picks the costliest one users feel, then the costliest one the team feels.

The owner's rule decides every trade-off: **what is best for our users.** A faster product, a faster path to shipping fixes, or less code to break counts; a nicer number on its own does not.

## Repository bindings

- Error memory: check `.agent/skills/error_memory/ERROR_LEDGER.md` before debugging any failure the work causes.
- Issue ledger: `.agent/test_ledger/OPEN_ISSUES_V4.md` is the only place to log a target, its measurements and its owner decisions.
- Real-user evidence: [`.agent/REAL_USER_AUTHENTICITY.md`](../REAL_USER_AUTHENTICITY.md). Emulators, mocks and local production builds are labelled as such; they never prove production.
- Quality: `docs/PLATINUM_QUALITY_STANDARDS.md`, and `/plat` before publishing a substantive branch.
- Asset deletion fail-safe (CLAUDE.md §7): ask the owner before deleting anything in `.agent/skills/`, `.agent/workflows/`, `execution/`, or an `indii-` asset.
- Delivery: [`branch-safety.md`](branch-safety.md) and [`/end`](end.md). Never request a review; the owner merges.

## 1. Frame the target

1. Name the target in the user's terms ("the sign-in screen appears sooner", "a fix reaches users sooner because CI is shorter") and the number that stands for it.
2. Take a **baseline on the real system** and cite its source: a CI run id, a production or local production build, a measured profile. Note the conditions (fresh profile, network shaping, median of N).
3. Set the goal as a number ("5x", "3 min", "75% less"). A goal is not met until a measurement says so.
4. Record the target, baseline and goal as one issue in the ledger before changing code.

## 2. Find the biggest real cost

Measure where the time or bytes go before choosing a fix. Never estimate in place of a measurement; when you model, label the figure "modelled" and check it against the next measurement.

- **Unit-test run:** time `npm test -- --run`; compare with `VITEST_ISOLATE=1` to see per-file process cost. Process start-up, jsdom and library loading per file dominated here (347 s → 57 s by reusing workers through `vitest.recycling-runner.ts`).
- **PR CI:** read job and step timings from the run: `gh api repos/<owner>/<repo>/actions/runs/<run-id>/jobs` with a jq projection of `started_at` and `completed_at` per job and step. The run's wall time is set by its slowest job; per-job setup (checkout, dependency cache, browsers) is paid by every parallel job.
- **E2E shards:** each shard uploads its Playwright JSON report as `e2e-timings-<n>`. Download them (`gh run download <run-id> -p 'e2e-timings-*'`; if this machine cannot reach GitHub's artifact storage, use a machine that can) and refresh `e2e/shard-durations.json` with `node scripts/e2e-shard.mjs --update`. Look at per-worker load, not only per-shard totals: Playwright hands spec files to workers in path order, so a long file can start late.
- **Page weight:** build for production and list the scripts the screen loads before it is usable, raw and compressed. Follow the import chain from the entry (`main.tsx` → `App` → store → services) to find what pulls the weight in.
- **Startup or reopen:** local production build, fresh or restarted browser profile, shaped network, median of at least 9 runs; look for forced layouts and work done before the first paint.
- **Unreached code:** compare the production build's sourcemaps with the source and resolve every import from every entry point (renderer, workers, functions, scripts, tests run by path). A file is unreached only when no entry point reaches it **and** nothing names it as a string (dynamic import, worker URL, callable or route name, a test or workflow that opens it by path).
- **Unused exports or registries:** list each entry with its callers in shipped code; tests alone do not count as use.
- **Broken scripts:** run each, or resolve its imports; a script that imports a path that no longer exists is broken whatever its name promises.

## 3. Decide with the owner when it is theirs to decide

Deleting a group of files, dropping or splitting tests, spending money, or changing what users see is the owner's call. Ask in one short list: each option with its user effect, the recommended one first. Without such a question, choose by user benefit and say what was chosen. Record each owner decision, dated, in the issue. Check what a resource costs before weighing it: GitHub-hosted runners cost nothing while the repository is public, but a private repository or a paid runner (`vars.CI_RUNNER`, for example Blacksmith) bills per minute, so extra parallel jobs then trade money and the account's limit on jobs running at once for speed.

## 4. Change one verifiable unit

State the expected number and the failure signal, then make the complete change.

- **Never weaken tests.** Do not skip, disable, quarantine or loosen a test to gain speed. Make a long test faster by splitting it into independent tests that cover the same ground (each sets up the state the earlier steps would have produced), then let them run in parallel.
- **Playwright:** a test belongs to the file where `test()` is called. Shared journeys live in `e2e/fixtures/`, and each spec file declares its own tests, or the shard planner places them wrongly. `file:line` filters cannot split tests generated by one loop.
- **Test-runner changes:** prove the runner still catches bugs: plant a few real bugs and check that the same tests fail under the old and the new mode, and that the pass/skip counts are unchanged.
- **Test-state leaks:** a file that fails only in the first pass of `npm test -- --run` leaks state from an earlier file. Find the leaking state and fix it at the root (state that must survive `vi.resetModules()` lives on `globalThis`; environment changes go through `vi.stubEnv`). Never add the file to an ignore list.
- **Deletion:** remove the code, the tests that test only it, and its rows in catalogs, READMEs and docs, in the same unit. Keep what a plan marks as backlog unless the owner says otherwise.
- **Oversized files:** split along real seams under the 1,000-line budget and shrink `scripts/file-size-budget.allowlist.json`; never grow it.
- **CI:** drop work nothing consumes (an artifact no job or person downloads), keep every check `ci-gate` requires, and spread long work across parallel jobs only when its setup cost is less than the time saved. Jobs beyond the account's concurrent-job limit wait for a runner: check `started_at` against `created_at` before crediting more shards.
- **Local runs that write tracked files** (screenshots, reports): restore those files afterwards and delete what the run created; never commit them.

Verify locally in proportion: the affected tests, `node scripts/typecheck.mjs --force`, `npm run lint`, `npm test -- --run`, and `npm run build:studio` when the build is affected. Run focused e2e specs locally with two workers when e2e files change.

## 5. Re-measure on the real system

Push and measure the same way as the baseline. Compare with the model and explain any gap from evidence (the cancelled-by-newer-push run, runner queueing, a file that started late). A `ci-gate` failure from a run cancelled by a newer push is not a test failure; measure the newer run. After two attempts with the same mechanism that miss the number, stop repeating it: instrument, find the next real cost, and try a different mechanism.

## 6. Record and report

- Ledger: baseline, each measured step with its run id or build, what is modelled versus measured, owner decisions, and what is left to reach the goal and why. Add a reusable failure pattern to `ERROR_LEDGER.md` only when it is new.
- PR title and body: the measured before → after numbers.
- To the owner, in plain words: a before/after table, what was removed, what is only modelled, and the **owner-only list**: what only they can do (merge, buy, sign in, a dashboard check). Before telling the owner to set something up, check whether it already exists (for example, list secret names on a machine that can see them).

## Exit

Continue until the goal has a measurement, or the remaining cost is named with evidence and the owner has decided what to do about it. Then run `/end`.

> **Mainline delivery gate:** Read [`branch-safety.md`](branch-safety.md) before code, git, or CI actions. It defines delivery through Entire task branches; use an Entire Trail only when the user asks for one.
