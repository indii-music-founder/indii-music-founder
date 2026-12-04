---
description: ATB (All the Bugs) — real-user QA and repair loop, from reproduced failures through issue tracking, coherent fixes, exact-commit CI, and deployed UI verification. Portable across Claude, Codex, and Gemini Antigravity.
---

# /atb — All the Bugs

Resume the authorized QA and repair assignment from current evidence. This workflow is portable across Codex, Claude Code, and Google Antigravity: use the available browser, repository, issue, and CI tools without requiring a particular agent platform. Preserve the user's scope and any active goal. Invocation does not grant blanket publishing or approval rights, or authorize new goals, automations, extra agents, or permanent monitors.

## Repository bindings

- Real-user evidence rules: [`.agent/REAL_USER_AUTHENTICITY.md`](../REAL_USER_AUTHENTICITY.md). Read it before any live-user, browser, release-acceptance, or production claim.
- Error memory: check `.agent/skills/error_memory/ERROR_LEDGER.md` before debugging a reproduced failure.
- Issue ledger: `.agent/test_ledger/OPEN_ISSUES_V4.md` is the only place to log issues; never create standalone issue files.
- Delivery: [`branch-safety.md`](branch-safety.md) and [`/end`](end.md). Agents publish task branches; the repository owner handles merging to `main`.
- Quality gate: run `/plat` before publishing a substantive branch.

## Establish the actual starting state

Inspect the issue queue, working tree, pending delivery, and signed-in UI. Read applicable repository instructions, branch rules, and real-user testing policies before edits. Follow those policies rather than assuming every project uses main, direct pushes, or deployment on push. Preserve owner changes; do not silently stash, reset, overwrite, or include them in a repair. If a delivery cycle is live, follow that exact commit and run before starting unrelated edits. Historical notes locate evidence; they do not prove the current state.

On a live account, begin with read-only discovery unless an isolated QA mode or disposable account has been verified. Prior authorization in the same session remains usable; do not repeatedly ask for it. Reuse existing media and internal assets where supported, and ingest supplied test files through the normal UI as a user would.

If credentials are missing or expired, stop the affected operation, provide the official clickable sign-in link or tool-generated authorization flow, and wait. Do not switch credentials, mint tokens, impersonate accounts, or use adjacent authentication without authorization for that exact approach.

If a required capability is unavailable, say which part cannot be verified and continue independent authorized work. Source inspection and screenshots supplied by the user are useful evidence, but do not claim to have operated a UI you could not access.

## Work the loop

1. Map visible features and realistic user journeys. Prioritize blocked journeys and current reproduced issues. For artist software, include agent tool use, uploaded media, internal drag-and-drop, usable saved outputs, and self-reporting where relevant. Adapt to the actual product instead of assuming it has these features.
2. Perform the normal signed-in workflow. Record exact steps, expected and observed results, screenshots, and relevant console/network evidence. Retry independently before confirming a bug. Separate suspected, historical, and untested problems from reproduced findings. Redact credentials, private URLs, and unrelated user data from artifacts and issue text. In live acceptance reports, state the environment URL, verified account mode, whether signup was observed, and the actual plan or "unknown"; do not infer a free tier from the test account.
3. Check for an existing issue before reporting. Within an authorized bug-reporting task, use the app's self-reporting surface (such as Boardroom), then independently verify the issue receipt and content. A chat success claim is insufficient. Direct fallback reporting needs existing authorization; do not infer permission for unrelated external messages.
4. Trace the reproduced failure to its cause and make a coherent repair within repository rules. Run meaningful local checks for the affected behavior and required gates. Distinguish pure or structural tests from real-user proof; mocks, injected success state, auth bypasses, and altered product behavior cannot establish live acceptance.
5. Deliver through the repository's prescribed branch and review process within existing authorization. Record the exact commit, CI run, and deployment. Inspect actual failing logs before repairing a gate. Keep a live watcher attached to its exact handle; a timeout is not terminal and is not a reason to restart it. While CI runs, perform independent safe QA or prepare the next repair without mixing unrelated changes into the current cycle.
6. After successful deployment, repeat the original workflow through the normal UI and retry it independently. Check the usable saved artifact, downloaded file, job receipt, or published result required by that journey, rather than accepting a toast or agent claim. Close an issue only when its full scope is verified; partial recovery stays open with precise remaining work and evidence.

## Scope, reporting, and completion

No real releases, payouts, payments, contract signatures, or third-party communications without specific authorization. A disposable account is not blanket permission for outside effects. Any authorized social test must include the user's requested disclosure, such as AI-generated music/art, test purpose, and upload through the software. Do not claim publication without an actual verified receipt. Stop retries that risk duplicate external effects; inspect status before repeating.

Keep the feature map, persona/journey reports, issue evidence, and delivery status current when those are part of the assignment. Use the repository's required ledger and artifact locations. Explain what is confirmed, fixed, awaiting deployment, still failing, or untested in simple words. Avoid redundant permission requests and unverified success claims.

Continue toward the requested end state, not merely a passing test count or a smaller set of closed issues. Before saying the app is bug-free, verify every in-scope requirement and journey against current evidence, including remaining failures and coverage gaps. Keep existing goals active while required work remains; use platform goal status tools only when available and authorized. Follow the active goal's blocked-audit rules when applicable. If genuinely blocked, identify the concrete missing authorization or external condition. Do not mark completion merely to end a turn.

> **Mainline delivery gate:** Read [`branch-safety.md`](branch-safety.md) before code, git, or CI actions. It defines delivery through Entire task branches; use an Entire Trail only when the user asks for one.
