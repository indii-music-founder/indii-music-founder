# Triage Labels

The engineering skills speak in terms of five canonical triage roles. indii tracks issues in the master ledger ([`issue-tracker.md`](issue-tracker.md)), not GitHub Issues, so each role maps to the ledger's status vocabulary (🔴 OPEN / 🟡 PARTIAL / ✅ FIXED / 🟢 WONTFIX) plus the entry's own lines. There are no label strings to apply.

| Triage role | Ledger state | What the entry shows |
| --- | --- | --- |
| Needs Evaluation | `🔴 OPEN` | `Evidence` and `Impact` recorded; no scoped `Fix` / `Acceptance` yet |
| Needs Information | `🔴 OPEN` | A dated note naming the missing information and who must supply it |
| Ready for Agent | `🔴 OPEN` or `🟡 PARTIAL` | Concrete `Fix` and `Acceptance` lines an agent can execute without owner input |
| Ready for Human | `🔴 OPEN` or `🟡 PARTIAL` | `Fix` / `Acceptance` plus a dated note that the remaining step needs the owner (credentials, live signed-in acceptance, a product decision, an external account) |
| Won't Fix | `🟢 WONTFIX` | A dated note with the decision and its reason |

## Triage flow

```
New entry (🔴 OPEN, Evidence + Impact)
   │
   ├─▶ missing information ─▶ dated note naming it ─▶ re-triage when supplied
   │
   ├─▶ Fix + Acceptance scoped ─▶ agent works it ─▶ 🟡 PARTIAL ─▶ ✅ FIXED (Closure evidence: commit + CI run URL)
   │
   ├─▶ needs the owner ─▶ dated note naming the owner step
   │
   └─▶ decided against ─▶ 🟢 WONTFIX
```

## When a skill mentions a triage role

Write the state from the table above into the entry instead of applying a label. For example:

- "Apply the AFK-ready label" → make sure the entry has concrete `Fix` and `Acceptance` lines.
- "This needs triage" → create the `🔴 OPEN` entry with `Evidence` and `Impact`.
- "Waiting on the reporter" → add a dated note naming the missing information.
- "Won't fix" → set `🟢 WONTFIX` with the reason.
