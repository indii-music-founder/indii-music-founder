# /lean — Measured Speed & Dead Weight

Thin Claude entry point for the canonical shared workflow used by **Claude**, **Codex**, and **Gemini Antigravity**.

Read and follow **`.agent/workflows/lean.md`** step-by-step. It is the canonical contract; this adapter does not define a separate protocol. `/lean <target>` names one target (unit tests, CI, page weight, startup, unreached code, test leaks); plain `/lean` picks the costliest one users feel. If the host cannot load the workflow, report the entry-point gap instead of approximating it.
