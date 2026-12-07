# Issue Tracker: Master Ledger

Issues, bugs, test failures, and tasks for indii live in one file: [`.agent/test_ledger/OPEN_ISSUES_V4.md`](../../.agent/test_ledger/OPEN_ISSUES_V4.md) (`CLAUDE.md` §8). Coding agents do not use `gh issue` or GitHub Issues (`CLAUDE.md`, "No Direct GitHub Agent Workflows"). V2 and V3 are sealed; their history lives in `.agent/test_ledger/archive/`.

## Conventions

- **Create an issue:** append a `### ISSUE-NNNN: <title>` section to the V4 ledger. Take the next number after the highest `ISSUE-` heading on current `origin/main`, and check open branches for the same number before using it. Each entry carries `Status`, `Severity`, `Module`, `Evidence`, `Impact`, `Fix`, and `Acceptance` lines.
- **Read an issue:** `grep -n "ISSUE-NNNN" .agent/test_ledger/OPEN_ISSUES_V4.md`, then read that section. IDs below ISSUE-1624 that are not in V4 resolve in the V3 archive.
- **List open issues:** `grep -nE "^\- \*\*Status:\*\* (🔴|🟡)" .agent/test_ledger/OPEN_ISSUES_V4.md`, or `node scripts/issue-ledger-inventory.mjs` for counts.
- **Update an issue:** the ledger is append-only. Add a dated note such as `- **Fix progress (YYYY-MM-DD):** …` and update the `Status:` line. Never delete history.
- **Close:** set `✅ FIXED` only with a `Closure evidence:` line naming the commit and its CI run URL. Never write "fixed" in a `🟡 PARTIAL` status. Use `🟢 WONTFIX` for a decision not to pursue.
- **Order of work:** record fix sequence and `Depends on:` lines in the entries themselves, not only in chat.

`node scripts/validate-issue-ledger.mjs` checks the ledger rules locally and in CI (`.github/workflows/issue-ledger-integrity.yml`).

## When a skill says "publish to the issue tracker"

Append a new V4 ledger entry with the triage state from [`triage-labels.md`](triage-labels.md). Show the owner the exact entry first when the skill asks for approval before publishing.

## When a skill says "fetch the relevant ticket"

Read that `ISSUE-NNNN` section from the V4 ledger (or the V3 archive for older IDs), including its dated progress notes.
