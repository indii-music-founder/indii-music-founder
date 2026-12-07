# Primitives review — 2026-12-04

Fresh, bounded review taken at `main` = `aca85511a`. This is not certification that
every primitive or customer path is complete.

It replaces the medium/low findings of the
[2026-11-17 review](primitives-review-2026-11-17.md), which were never recovered:
they existed only in an earlier session's chat. Rather than reconstruct them, this
pass swept the defect class behind the 2026-11-17 high finding H1 across the rest of
the code.

## Scope and method

- **Primitive 5 — Token budgeting.** Every `ExecutionTokenBudget.reserve` call site,
  and every TypeSafe Jev judgment that runs inside an agent execution, checked for a
  `SemanticCallAdmission` that charges it to the run's shared allowance.
- **Not covered in this pass:** a sweep of Primitive 4 (claim-before-side-effect)
  beyond the 2026-11-17 H2 fix, and the other primitives. They remain open review
  scope, not "no findings".

Admission is optional by design: judgments a person triggers from the UI run outside
any agent execution and have no budget to charge. The findings below are judgments
that run *inside* an execution while a budget exists.

## Findings

### M1 — Routing judgments bypassed the turn's execution budget (Medium) — fixed

- **Where:** `packages/renderer/src/services/agent/components/AgentOrchestrator.ts`:
  `refineInjectionRisk` (security gate), `judgeBoardroomIntent`,
  `judgeSpecialistAgentRoute`, `judgeOrchestrationComplexity`.
- **Defect:** The routing model call is charged to `executionTokenBudget(context)`
  (`generateRoutingResponse`), but the four Jev routing judgments in the same file ran
  without an admission. Their tokens were never counted, and they still called out
  after the allowance was exhausted. `refineInjectionRisk` already accepted an
  admission; the other three had no parameter for one.
- **Fix:** `routingAdmission(context)` binds the turn's existing budget (same 1.5M
  limit as routing). The three judgments gained an optional trailing `admission`
  parameter, passed through to `invokeTypesafeJudge`. Routing runs before any durable
  execution record exists, so the checkpoint is a no-op; an exhausted allowance makes
  the judgment abstain, and routing falls back exactly as when Jev is unavailable.

### M2 — Agent tools ran Jev judgments outside the execution budget (Medium) — fixed

- **Where:** `generate_ad_matrix` (`MarketingTools.ts` →
  `MultiShapeAdMatrixService.generateAndScoreMatrix` → `judgeAdMatrixCut`) and
  `consult_product_skill` (`SwarmTools.ts` →
  `ProductSkillRegistry.searchProductSkillByIntentAsync` → `judgeSkillIntent`).
- **Defect:** Both tools receive the agent context from `wrapTool` but passed no
  admission. `generate_ad_matrix` compiles 4 variants by default (up to 12) and runs
  up to two `judgeAdMatrixCut` calls per variant (pre-flight and refinement), none of
  them counted.
- **Fix:** Both tools build an admission from the context they already receive;
  `generateAndScoreMatrix` takes an optional `admission` and passes it to both judgment
  calls.

### M3 — Ad-matrix autorater fallback spends model tokens outside the budget (Medium) — fixed 2026-12-07

- **Where:** `VideoAdAutorater.evaluateWithAutoRedo`, called once per ad-matrix variant
  with up to 3 attempts (`VIDEO_AD_MAX_CORRECTION_ATTEMPTS = 2`).
- **Defect:** Each attempt first calls the `evaluateVideoAdCut` callable, which the
  server meters with `enforceOperationCost`. When the server path falls back, the
  client calls `AutonomousIntelligence.generateStructuredData` on the CONDUCTOR model
  with up to 4 keyframe images, with no execution-budget reservation.
- **Also found:** `BrandVisionQC.runCreativeVisionCheck`, run on every evaluation, is a
  client-side vision call with the same gap.
- **Fix (2026-12-07):** `runBudgetedModelCall` (`governance/ModelCallBudget.ts`) reserves
  the projected cost of a client model call that reports no usage, keeps it afterwards,
  and refuses the call when the allowance cannot cover it. The autorater's client
  fallback and the brand vision check use it with the run budget that
  `generateAndScoreMatrix` now passes as `tokenBudget`. A refused call holds the cut back
  (no score, or a brand review that is not approved), as the existing fail-closed paths do.

### L1 — Context-pipeline skill judgments run before a budget exists (Low) — fixed 2026-12-07

- **Where:** `ContextPipeline.buildContext` calls
  `searchProductSkillByIntentAsync` (→ `judgeSkillIntent`) once per turn (the second
  call site runs only when the first did not).
- **Defect:** The pipeline builds the context before the execution's `AgentContext`
  and budget exist, so these judgments cannot be charged today.
- **Fix (2026-12-07):** `AgentService` creates the turn's budget on a carrier object
  before building context, passes it to `buildContext` as an admission for the skill
  judgment, and binds the built context to that same budget with
  `inheritExecutionTokenBudget`, so the run's later calls draw on the same allowance.
  `runAgent` without a parent context does the same.

## Verification

Structural (mocked) tests only; no live Jev or model call was made.

- New tests, each written to fail before its fix (observed for the first four):
  - `typesafeJudgments.simpleChoice.test.ts`: the three routing judgments skip the
    remote call when their admission's budget is exhausted.
  - `AgentOrchestrator.test.ts`: all four routing judgments receive an admission bound
    to `executionTokenBudget(turnContext, 1_500_000)`.
  - `MultiShapeAdMatrixService.test.ts`: every `judgeAdMatrixCut` call, including the
    refinement pass, receives the supplied admission.
  - `ProductSkillRegistry.test.ts`: `consult_product_skill` passes an admission bound
    to the caller's budget.
  - `MarketingTools.test.ts`: `generate_ad_matrix` passes an admission bound to the
    caller's budget (written after the service fix; it fails without the tool wiring).
- Agent, tools, skills, marketing, config and orchestrator suites: 1,360 passed.
  Renderer agent + config suites: 3,218 passed. `npm run typecheck`: clean.

## Follow-up verification (2026-12-07)

Structural tests only. New: `ModelCallBudget.test.ts` (4), brand-QC budget tests (2),
autorater fallback budget tests (2), ad-matrix `tokenBudget` pass-through (1, failed before
the fix), `ContextPipeline.budget.test.ts` (2, the admission test failed before the fix).
Agent, marketing and security suites: 502 passed. `npm run typecheck`: clean.
