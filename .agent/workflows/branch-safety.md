# Agent delivery through Entire branches

Coding agents publish locally validated work on task branches through Entire. The repository owner handles remote CI and merging to `main`.

## Solo-owner review policy

All coding agents publish routine changes without GitHub review requests or required human or automated code review. Review is optional when the owner asks for it. Keep local validation and existing CI workflows in place.

## Start from current main

1. Read this policy before code, Git, CI, or push actions. Confirm that `origin` points to the repository's `entire://` remote. Fetch `origin` and inspect the worktree. Preserve concurrent and unrelated changes.
2. Create a fresh `codex/<task>`, `claude/<task>`, or `antigravity/<task>` branch from current `origin/main` for each coherent batch.
3. Stage only files that belong to the batch. Run the relevant local validation and commit the changes. Check the latest `origin/main` before publication. If the base changed in ways that affect the batch, integrate those changes safely and rerun the affected local checks.

## Publish the branch

1. Push through `origin` with an explicit refspec, such as `git push origin HEAD:refs/heads/codex/<task>`. If the user asks for an Entire Trail, use `entire agent-help trail` for the publication and linking commands.
2. Report the branch, commit SHA, local verification, and any acceptance work that remains. Continue with the next batch as requested. Remote CI status, GitHub review requests, pull requests, and merging are outside this delivery workflow.
3. If authentication expires, surface the official Entire login flow. Preserve branch protections and existing history. Never force-push or change the remote to deliver a task.

## Sharing main with other agents

Several agents work in this repository at the same time (owner's instruction, 2026-12-04: every agent works on its own branch and stays out of the others' way).

1. Never commit on `main` and never push to `main` directly, through Entire or GitHub. Work lands only as one coherent batch from a task branch.
2. Land a batch through a pull request (GitHub or Entire, whichever works; squash). The goal is that every batch ends up on `main` successfully. A running "Deploy to Firebase Hosting" is never cancelled (`cancel-in-progress: false`); GitHub keeps one pending run and replaces it with each newer push, so only the newest commit deploys next. Merge deploy-triggering batches one at a time, and verify production against the run that actually deployed your commit. Changes limited to `docs/**`, `*.md` and `.agent/**` do not trigger a deploy, except `.agent/capabilities/catalog.json`, which does.
3. Other sessions' branches, worktrees, stashes and uncommitted files are work in progress. Do not merge, rebase, clean up or finish them.
4. Shared append-only files (`.agent/test_ledger/OPEN_ISSUES_V4.md`, `.agent/skills/error_memory/ERROR_LEDGER.md`, `CLAUDE.md` and its mirrors): merge current `origin/main` immediately before publishing, and take the next free `ISSUE` number from `origin/main` at commit time.
5. After a deploy you depend on, check that the finished run's commit contains yours; a newer merge may have replaced the pending run.
