# Deel Patterns → indii Post-Mastering BOS — Implementation Plan (2026-11-28)

**Living plan.** Update §8 (Current State) before ending any session that touches this work.

Source brief: five Deel product/GTM patterns mapped to indii (split payout routing, contract
generation, cost/recoupment forecasting, event/webhook architecture, founder funnel).
Predecessor: [`post-mastering-admin-engine-plan-2026-09-26.md`](post-mastering-admin-engine-plan-2026-09-26.md)
— its master lifecycle FSM, administrative tasks, admin ledger receipts, master ingestion
runbook, and shared share-units module have landed and are the foundation this plan builds on.

Product boundary (non-negotiable; see ERROR_LEDGER 2026-08-08 "Legal planning completion is
not filing or readiness authority"): indii is the artist's preparation, tracking, and
execution layer. It is **not** the PRO, publisher, royalty administrator, employer of
record, tax adviser, or legal adviser. Every generated agreement, forecast, and benchmark
carries that disclosure. A signature receipt records who signed which bytes; it is never a
claim of legal sufficiency, registration, or filing.

---

## 0. Jev advisory (planning input, not authority)

Three synthetic advisory calls to TypeSafe System One (`jev-1.14.0`). State held only pillar
descriptions, a code-audit summary, and constraints — no user data or credentials.
Requests: `req_01a2233f317078d7934b8ce81ee0a9df`, `req_01a2233f60c279a29dcbed9bab24cab3`,
`req_01a2234b584c77c9acda8abf98249ab1` (challenger pass on the verified audit).

| Question | Jev answer | Adopted? |
|---|---|---|
| Which pillar first | **P4 events** (p=0.71; P1 0.24) | Yes |
| Which pillar last | **P5 onboarding/benchmarks** (p=0.62; P3 0.29) | Yes |
| Middle order | **P2 contracts → P1 payouts → P3 calculator** (p=0.76; P2→P3→P1 0.22) | Yes |
| Auto-execute transfers after signatures, no per-run approval | **No** (p(yes)=0.10) | Yes — staged + approved per run |
| Ship public third-party webhooks this phase | **No** (p(yes)=0.10) | Yes — internal consumers first |
| Contract generation method | **Deterministic versioned templates** (p=1.00) | Yes |
| Publish benchmarks from beta data | **No** (p(yes)=0.22) | Yes — instrument now, publish above k-threshold |
| Calculator math in shared pure module | **Yes** (p=0.88) | Yes |
| E-sign path independent of PandaDoc (creds are mock) | **Yes** (p=0.78) | Yes |
| Collaborator invite built inside signing flow | **Coin flip** (p=0.54) | Partial — signing link in P2, full funnel in P5 |
| Single biggest delivery risk | **Scope** (p=0.66; legal 0.18, money 0.15) | Mitigated by phase gates in §7 |
| *Challenger:* reuse `musicCatalogEvents` + delivery machine over a new outbox | **Yes** (p=0.92) | Yes (§2) |
| *Challenger:* payout recipients only from admin ledger receipts; lock down `users/{uid}/splits` | **Yes** (p=0.85) | Yes (§4.0) |
| *Challenger:* treat in-app signing as net-new, minimal, no legal-sufficiency claim | **Yes** (p=0.85) | Yes (§3.3) |
| *Challenger:* client-writable splits read by payout staging is a fix-first defect | **Yes** (p=0.86) | Yes (§4.0) |

Final order: **P4 → P2 → P1 → P3 → P5.** Each phase ships alone; no phase starts until
the previous one's exit gate passes. §4.0 (splits lockdown) is a security prerequisite and
may ship ahead of P4.

---

## 1. Audit — what exists vs what each pillar needs (verified 2026-11-28)

| Pillar | Reuse (verified present) | Gap |
|---|---|---|
| **P4 Events** | `packages/shared/src/schemas/musicEvent.ts` (18 event types, `MUSIC_DOMAIN_EVENT_SUBJECT_TYPES`, provenance); **persisted, server-only** `users/{uid}/musicCatalogEvents` + `organizations/{orgId}/musicCatalogEvents` written by `functions/music/canonicalMusicCatalogStore.ts` (`appendEvent`; claims path writes state + event in one transaction with deterministic `eventId`); `packages/shared/src/schemas/musicEventDelivery.ts` (deterministic `deliveryId` per event+consumer, claim/ack/fail commands, lease, retry, dead-letter); HMAC `functions/webhooks/dispatcher.ts` + `webhook_queue`; Inngest (`functions/orchestration/inngest.ts`); `functions/audit/masterFsm.ts` (`transitionMasterLifecycle`) | Delivery machine has **no consumer and no persisted records**; nothing relays stored events to Inngest; no event types for master lifecycle, agreements, payouts, ad spend, royalty ledger, budget plans; no `payout_batch`/`budget_plan` entity types; `masterFsm` transitions emit nothing; `packages/sdk` targets `/tracks`, `/distributions` routes no server serves |
| **P2 Agreements** | `legal/exportSplitSheet.ts`, `modules/legal/components/SplitSheetGeneratorModal.tsx`, `mcp/tools/registerSplitSheet.ts` (sha256 ids + idempotency; sheets `recorded_unsigned`), PandaDoc adapter `legal/digitalSignature.ts` (`sendForDigitalSignature`) + `pandadocProxy.ts`/`pandadocWebhook.ts` (creds **mock**), renderer `services/legal/DigitalSignatureService.ts` (DocuSign/PandaDoc), `adminLedger.ts` (`LedgerSignatorySchema.receiptHash`), `shared/src/distribution/ddexBuilder.ts`, registration work-for-hire fields | No template registry; no generation from release/DDEX metadata; **no vendor-independent signing primitive**; no agreement lifecycle |
| **P1 Payouts** | `shared/src/finance/shareUnits.ts` (`toShareUnits`, `splitsResolveExactly`), immutable `AdminLedgerReceipt.splits` (`shareBasisUnits`, totals 1,000,000, written by `masterIngestionRunbook.ts`), `calculateRoyaltyAllocations.ts` (`calculateProvisionalAllocation`, BigInt largest-remainder), `stripe/connect.ts` (`createTransfer`), `stripe/splitEscrow.ts` (ISSUE-1079 hardening), `mcp/tools/stageStripePayouts.ts` (verifies accounts, moves no money, writes server-only `payoutBatches`), `functions/video/approveSessionEditPlan.ts` (server approval bound to content hash), tax-form callables | **Defect:** `stageStripePayouts` reads recipients from `users/{uid}/splits`, which `firestore.rules` lets the owner client write freely and no product code writes; `users/{uid}/payouts` is also owner-writable; no payout schedule; no approve-then-execute path for a staged batch |
| **P3 Calculator** | `shared/src/foundry/DecimalMoney.ts`, ad `execution/ad-adapters/base.adapter.ts` (integer-cent budget invariants, cost-per-outcome math) + Meta/TikTok/Google adapters, `orchestration/marketing/firestore-recoupment-ledger.ts` (`financeRecoupmentLedgers` / `financeRecoupmentReservations`, committed actual ad spend), `users/{uid}/credit_transactions` (`subscription/deductCredits.ts`) + `STANDARD_CREDIT_PACKS.priceUsdCents` (`creditWallet.ts`), finance UI `LabelDealRecoupment.tsx`, `WaterfallChart.tsx`, `HiddenCostHarnessPanel.tsx`, `RevenueProjections.tsx` | No unified pre-release budget model; waterfall/recoupment math lives in components; no break-even solver; no per-operation generation price table (cost must come from actual credit transactions or user input) |
| **P5 Funnel** | `foundingArtist/{waitlist,admin,communications}.ts` (`foundingArtistEvents`, `FOUNDING_ARTIST_CONSENT_VERSION`), admin `FoundersPortal.tsx`, share cards / `nowWhat` | No collaborator invite at sign-off; no opt-in benchmark instrumentation; no aggregation with a minimum-sample guard |

---

## 2. Phase P4 — Domain event relay (foundation)

Goal: every release-relevant state change records one deterministic event in the **existing**
event store, and a relay delivers it to internal consumers through the **existing** delivery
state machine. No new event collection. Public webhooks out of scope this phase.

### 2.1 Schema (additive only — existing values untouched)
- `MusicDomainEventTypeSchema` gains: `master.lifecycle_changed`, `agreement.generated`,
  `agreement.signature_requested`, `agreement.signed`, `agreement.voided`,
  `payout.batch_staged`, `payout.batch_approved`, `payout.transfer_settled`,
  `payout.transfer_failed`, `ad_spend.committed`, `royalty_ledger.updated`,
  `budget_plan.saved`. (DDEX validation is covered by `master.lifecycle_changed` into
  `DISTRIBUTION_READY`, which already requires the ERN build + validation.)
- `MusicEventEntityTypeSchema` gains `payout_batch` and `budget_plan`; every new event type
  gets a `MUSIC_DOMAIN_EVENT_SUBJECT_TYPES` entry (e.g. `agreement.*` → `agreement`,
  `master.lifecycle_changed` → `sound_recording`, `ad_spend.committed` → `campaign`,
  `royalty_ledger.updated` → `usage`).
- Cross-department review routes (`CROSS_DEPARTMENT_EVENT_ROUTES`, review pointers only):
  `master.lifecycle_changed` → distribution, publishing, rights, finance, marketing, creative;
  `agreement.*` → rights, publishing, finance; `payout.*` → finance;
  `ad_spend.committed` → marketing, finance, analytics; `royalty_ledger.updated` → finance,
  analytics, rights; `budget_plan.saved` → finance, marketing, creative, video. Jev
  (`req_01a223a944607de8a704babb8b130607`, `req_01a223a97363736190b29d79698f678b`) accepted
  the subject kinds (p=0.82). Its route additions at p≥0.60 were adopted: master +marketing
  0.70, +creative 0.65; budget +creative 0.64, +video 0.60. Below-threshold suggestions were
  not adopted.
- **Status:** §2.1 delivered 2026-11-28 (schema + routes + tests); no emitter writes these
  events yet.
- Event ids follow the existing deterministic convention (`claim-received:${claimId}`):
  `${eventType}:${aggregateId}:${aggregateVersion}`, which satisfies
  `InternalReferenceIdSchema` (never an ISRC/UPC-shaped value). Re-emits collapse on the
  same doc id via `transaction.create` (already-exists = already recorded).

### 2.2 Write path
- `recordDomainEventInTransaction(tx, firestore, scope, event)` in
  `functions/music/canonicalMusicCatalogStore.ts`. It lives beside the store's path and validation
  helpers rather than in a separate `lib` file, so neither is duplicated. It validates the scope,
  parses with `MusicDomainEventSchema`, rejects external-identifier-shaped ids, bounds JSON,
  and `tx.create`s into `scopeCollectionPath(scope, 'events')` **inside the caller's
  transaction** — the state change and its event commit or roll back together. A repeated
  event id aborts the caller's transaction instead of recording a duplicate.
- **First emitter delivered (2026-11-28):** `masterFsm.transitionMasterLifecycle` records
  `master.lifecycle_changed:{masterHash}:{lifecycleVersion}`. `lifecycleVersion` is a new
  monotonic counter on `MasterAdminState`, because history is capped at 200 and its length
  is not a version; legacy documents start from their history length. No-ops and illegal
  edges record nothing.
- Emitters (existing transition points only; no new state machines). The helper accepts a
  Firestore `Transaction` or `WriteBatch`. Delivered 2026-11-28/29:
  - `masterFsm.transitionMasterLifecycle` → `master.lifecycle_changed` (transaction).
  - `ingestEarningsReport.ts` → `royalty_ledger.updated:{batchId}:1`, in the receipt batch,
    which commits last; already-processed statements record nothing. Provenance is
    `USER_DECLARED`/`DOCUMENT` because statements are artist-uploaded and unverified.
  - `firestore-recoupment-ledger.ts` `commitCampaignBudget` → `ad_spend.committed:{reservationId}:1`
    (transaction), only when spend is actually committed. Zero commits (releases) and
    re-commits record nothing. `TransactionalContext` gained `create`.
  - `stageStripePayouts.ts` → `payout.batch_staged:{batchId}:1`. The job, the batch, and
    the event now commit in one `WriteBatch` instead of two `.add()` calls, so a staged
    batch can no longer exist without its job or event.
  - P2/P1/P3 add theirs as they land.

### 2.3 Relay
- `functions/events/domainEventRelay.ts` — `onDocumentCreated('users/{uid}/musicCatalogEvents/{eventId}')`
  → for each registered consumer, `CreateMusicEventDeliveryInputSchema` →
  `users/{uid}/musicEventDeliveries/{deliveryId}` (server-only rules, mirroring
  `musicCatalogEvents`) → `inngest.send({ id: deliveryId, name: 'indii/domain-event', data })`.
- Consumers acknowledge/fail via the existing claim/ack/fail commands. A scheduled sweep
  re-sends `PENDING`/`RETRY_WAIT` past their lease. Inngest's `id` dedupe is a 24-hour
  window only; the delivery state machine — not Inngest — is the idempotency authority.
- Scheduled sweep follows Anti-Pattern #13: unrecoverable errors rethrow and land as
  durable `DEAD_LETTER`, never swallowed.
- First consumers: (a) notification fan-out, (b) `administrative_tasks` auto-resolve when the
  blocking condition's event arrives, (c) release timeline projection.
- **Delivered 2026-11-29 (infrastructure; consumer registry empty):**
  `functions/events/domainEventRelay.ts`:
  - `relayDomainEvent` trigger. It returns before any I/O while no consumer is registered.
    Otherwise it fans out to deterministic `PENDING` deliveries; a re-run converges on the
    same ids.
  - `deliverDomainEventFn` Inngest worker. It runs claim under a 5-minute lease, then the
    consumer, then ack or fail. Exponential backoff (30 s doubling, 1 h cap) via
    `step.sleepUntil` in the same run. Inngest retries are off because the ledger owns
    them. Permanent errors and unregistered consumers dead-letter.
  - `sweepDomainEventDeliveries`, every 15 minutes, re-dispatches deliveries orphaned
    5 minutes past due (send failed, or worker died with its lease).
  - `musicEventDeliveries` is server-only in rules, with a `status` collection-group
    index override.
  - Only `users/` scope is relayed; organization-scoped events are not yet.
- **First consumer approved and delivered (2026-11-29): `master-milestone-push`**
  (`functions/events/masterMilestonePush.ts`).
  - Sends a phone push via the existing FCM sender when a master becomes
    `DISTRIBUTION_READY` ("Release ready to distribute") or `ADMIN_BLOCKED` ("Your release
    needs attention").
  - Other lifecycle steps are filtered by `accepts(event)` and get no delivery record.
  - A server-only `users/{uid}/push_receipts/{idempotencyKey}` claim (default-deny rules)
    prevents duplicate pushes on redelivery. A failed send releases the claim and throws,
    so the relay retries.
  - Pushes carry no internal reasons or hashes.
  - Relay contract change: `handle(delivery, { uid })` and optional `accepts`.
- **(Superseded) Owner decision pending — first consumer.** Pushes reach real phones and stay paused
  until chosen. Findings that shape the choice:
  - `users/{uid}/notifications` has no reader in the app (ISSUE-1738).
  - Payout approval has no UI yet, so a "payout ready to approve" push would point at
    nothing.
  - The existing FCM sender (`functions/remote/mobilePushNotifications.ts`) makes master
    milestones (distribution-ready / blocked) a natural first push.

### 2.4 Exit gate
- Unit: deterministic event/delivery ids; state change + event roll back together; relay
  re-send collapses; dead-letter after max attempts; subject-type map covers every new type.
- Rules emulator: clients cannot read/write `musicEventDeliveries`.
- Emulator: one master upload → `INGESTED` → event stored → consumer ran exactly once.
- `cd packages/firebase && npm run build` (root typecheck does not cover `packages/firebase`).
- Deferred, logged: public webhook subscriptions over `dispatcher.ts` + SDK route alignment.
- **Status (2026-11-29): met locally.** Every item above has passing evidence (units 2–7, §8).
  The end-to-end emulator run used real code throughout: `masterFsm` lifecycle →
  stored events → relay fan-out with the production consumer registry → delivery →
  push receipt.
  - Four routine transitions produced four events and no deliveries.
  - `DISTRIBUTION_READY` produced exactly one delivery, delivered once, with one receipt.
  - Re-running the worker was a no-op.
- **Still unproven:**
  - Firestore trigger and Inngest dispatch: called inline, not through the Functions
    emulator or a live Inngest.
  - A real FCM push to a real phone. The run had no phone registered, so the sender stopped
    before calling FCM.
  - Production behaviour after deploy.

---

## 3. Phase P2 — Standardized agreement generation + signing

Goal: from release metadata, produce versioned, deterministic agreement drafts; collect
signatures without depending on a vendor; feed signatory receipts into the existing
split-lock path.

### 3.1 Template registry (deterministic, Jev p=1.00)
- `packages/shared/src/legal/agreementTemplates/` — one file per template exporting
  `{ templateId, version, jurisdictionScope, requiredFields: ZodSchema, clauses: Clause[] }`.
  Clauses are fixed, owner-approved text with typed slots; no LLM-authored clause text.
- v1 templates: `split_sheet`, `producer_agreement` (points + credit),
  `featured_artist_clearance`, `work_for_hire_session`, `publishing_admin_mandate`
  (names the artist's chosen administrator; indii is not the administrator).
- `renderAgreement(templateId, version, fields) → { text, contentHash }` — pure;
  `contentHash = sha256(canonical({ templateId, version, fields }))`.

- **Owner decisions (2026-11-29):**
  1. The owner reviews template wording.
  2. v1 is US-only.
  3. Signing happens in indii, not PandaDoc.
- **Delivered 2026-11-30 (engine + first template):** `packages/shared/src/legal/`.
  - `agreementTemplate.ts` is a deterministic renderer.
    - Clauses are fixed text with typed `{{slot}}` tokens. Slot text is forced to one line
      and stripped of slot braces, so field values cannot inject clauses or slots.
    - It returns `contentHash`, the sha256 of the canonical `{templateId, version, fields}`
      and the agreement's identity, and `textHash`, the sha256 of the exact text a signer
      sees.
    - A template whose `approval.status` is not `approved` renders with a "DRAFT … Do not
      sign" banner and `signable: false`.
    - Every document ends with the not-legal-advice disclosure.
  - `templates/splitSheet.ts`: `split_sheet` v1 (US).
    - Composition and master recording shares are in exact basis units. Each section must
      total exactly 100%, and a person may appear only once per section.
    - Wording **approved by the owner on 2026-11-30**, based on the clause summary in chat
      and the file reference. The approved wording is frozen by a fingerprint test, and
      any clause change must ship as v2 with a new approval. Approval makes the template
      `signable`, but no signing exists until §3.3.
  - Jev advisory (`req_01a22a0da6887398910fcf833aa6ef22`): the draft is an adequate minimal
    sheet (p=0.60). It recommended none of eight candidate additions (all <0.5); the
    strongest were samples disclosure 0.38, signature block 0.37 (comes with §3.3 signing),
    not-work-for-hire 0.37, per-writer publisher 0.36 and creation date 0.35. These are
    inputs to the owner's wording review.
  - Remaining v1 templates: producer agreement, featured-artist clearance, work-for-hire
    session, publishing admin mandate.

### 3.2 Field sourcing
- `packages/shared/src/legal/agreementFieldResolver.ts` maps release metadata
  (`recordingSplits`/`compositionSplits`, as read by `masterIngestionRunbook.ts`) +
  `ddexBuilder` inputs + `musicEntity` identifiers → template fields, with shares as
  `shareBasisUnits`.
- Missing required field → new additive `AdministrativeTaskType` value
  `AGREEMENT_FIELD_MISSING` (schema + `isValidAdministrativeTask()` rules validator updated
  together); generation blocks until resolved.
- **Delivered 2026-11-30 for `split_sheet`:** `splitSheetFieldResolver.ts`.
  - Maps `trackTitle`, `isrc`, `iswc`, `compositionSplits` and `recordingSplits` (falling
    back to legacy `splits`), each `RoyaltySplit {legalName, role, percentage}`.
  - Role mapping:
    - composition: songwriter→songwriter, producer→composer;
    - recording: performer→artist, producer→producer, songwriter/other→other.
    - Any other role is returned as an issue, never guessed.
  - Shares with more than four decimal places are refused rather than rounded into 100%.
  - Emails are not carried into the document.
  - Returns every issue at once. Turning issues into `AGREEMENT_FIELD_MISSING` tasks is
    still to do (server side, with §3.3).
- Jev (runtime, advisory): a server judgment beside `functions/audit/judgments.ts`
  (same cooldown/threshold/heuristic-fallback pattern, `typesafeClient.ts`):
  `judgeAgreementCoverageGap` (noul) — "does this credit list contain a contributor with no
  covering agreement, or a role routed to the wrong template?" It may open an administrative
  task; it may never edit agreement text, shares, or status.

### 3.3 Signing (net-new primitive, Jev p=0.85)
- `users/{uid}/agreements/{contentHash}`, status
  `draft → signature_requested → partially_signed → executed | voided`. Server-only writes
  via an FSM guard modeled on `masterFsm.ts`; every transition records a P4 event.
- `SignatureProvider` interface. Default `InAppSignatureProvider` is new code: per-signer
  single-use expiring link, typed-name consent over the exact `contentHash`, server
  timestamp, hashed IP; stores a per-signer receipt hash. No claim of legal sufficiency.
  The existing PandaDoc path (`legal/digitalSignature.ts`) becomes an optional adapter,
  enabled only with real credentials.
- **Payee binding (required by P1).** Today a receipt's `collaboratorId` is the holder's
  legal name (`evaluateAdminLock` maps `legalName`/`name`), so no receipt can name a payee.
  Each signer authenticates to sign, and the signature records the signer's uid against
  their share line. `LedgerShareLineSchema` gains an optional `payeeUid` (additive,
  schema-versioned); only a line whose holder signed while authenticated carries one.
- On `executed` for a `split_sheet`: record `agreement.signed`; the runbook re-evaluates the
  master in `SPLITS_PENDING` and, when splits resolve exactly, writes the
  `AdminLedgerReceipt` with `signatories[].receiptHash` = the signer receipt hashes and
  `payeeUid` on each bound share line. The runbook stays the only writer of ledger receipts.
- Collaborator invite (Jev p=0.54 — minimal): the signing link offers optional account
  creation. Full funnel and attribution land in P5.

- **Delivered 2026-11-30 (server flow; no UI yet):** `packages/firebase/src/legal/agreements.ts`
  plus five callables in `agreementCallables.ts`. Each callable requires App Check, a
  verified non-anonymous account, and Arcjet; all are listed Present/Present in the Arcjet
  matrix.
  - `createSplitSheetAgreement`:
    - owner-only; reads `proprietaryIngestionReleases/{id}` and resolves the fields;
    - refuses unapproved templates;
    - creates `users/{owner}/agreements/agr_{contentHash}` (idempotent) with one signer per
      distinct holder name.
  - `requestAgreementSignatures`:
    - one link per unsigned person: a 32-byte token, stored only as its sha256 in
      `agreementSigningLinks`;
    - single use, 14-day expiry;
    - reissuing revokes the person's previous link.
  - `getAgreementForSigning`: shows the signer the exact text and its hash.
  - `signAgreement`: requires a signed-in account, explicit consent, the `textHash` the signer
    was shown, and the typed name matching their name on the sheet (case- and
    space-insensitive). It rejects one account signing for two people, and records signer
    uid, typed name, server time and a signature hash. The last signature sets `executed`.
  - `voidAgreement`: owner-only, before execution; stops every link.
  - Events (same transaction): `agreement.generated`, `agreement.signature_requested`,
    `agreement.signed` (once, on execution), `agreement.voided`.
  - Rules:
    - `users/{uid}/agreements`: owner read, no client writes.
    - `agreementSigningLinks`: no client access.
  - Signing page delivered (2026-11-30): standalone module `sign`, reached at `/sign#t=<token>`
    (`modules/legal/signing/AgreementSigningPage.tsx`, client in
    `services/legal/AgreementSigningService.ts`).
    - The token travels in the URL fragment, which browsers never send to servers.
      `buildSigningUrl` / `readSigningToken` live in `modules/legal/signing/signingLink.ts`.
    - The page needs a signed-in, non-guest account with a verified email; it says so instead
      of calling the server.
    - It shows the exact text, the name to type, and a consent box. Server messages (expired,
      used, replaced, text changed) are shown as written; internal errors are not.
  - Owner's side delivered (2026-11-30): a "Split sheet" panel on the release detail page
    (`modules/legal/signing/SplitSheetSigningPanel.tsx`).
    - It creates the sheet from the release (effective date = the owner's local today) and
      issues links.
    - Links are shown once, with copy buttons. Only their hashes are stored.
    - It shows who has signed, reissues links behind a confirmation (older links stop
      working), and cancels an unfinished sheet behind a destructive confirmation.
    - A fully signed sheet offers "Start a new sheet" for changed splits.
    - Server change: a cancelled sheet with identical content is restarted as a fresh draft
      under the same id. Its version keeps counting, its earlier signatures are discarded,
      and its old links are dead. Before this, an owner who cancelled could never recreate
      the same sheet that day.
- **Lock + payee binding delivered (2026-11-30):** `evaluateAdminLock` first looks for an
  executed `split_sheet` for the release.
  - It locks only if the release's current splits re-render to the signed `contentHash`,
    using the signed effective date.
  - The receipt records each signer's uid as `payeeUid` on their share lines
    (`LedgerShareLineSchema.payeeUid`, optional), with method `indii-signature@v1`, the
    real `signedAt` and the signature hash.
  - If the splits changed after signing, the lock is refused; it does not fall back to the
    legacy path.
  - The legacy owner-writable task path is relabeled `owner-attested@v1` (ISSUE-1748).
- **Lock re-check delivered (2026-11-30):** when the last person signs, `agreement.signed`
  re-runs the lock.
  - The runbook's bind step records `linkedReleaseId` on the master (optional
    `MasterAdminStateSchema` field, written by `setMasterLinkedRelease`).
  - The lock step is one exported function, `lockMasterIfReady`, used by both the runbook
    and a new relay consumer, `split-lock-recheck`.
  - That consumer (`functions/events/splitLockRecheck.ts`) takes `agreement.signed` events
    whose details carry a `releaseId`. It finds up to 20 masters bound to that release that
    are still `SPLITS_PENDING` and runs the lock for each.
  - A master that has left `SPLITS_PENDING` is skipped, so redelivery does nothing.
  - The legacy path now also needs an executed task for every person named in the splits.
    With no tasks it used to lock with no signatories (ISSUE-1749).
  - Limits:
    - Masters bound before this change have no `linkedReleaseId` until the runbook runs again
      for them.
    - The runbook and the consumer can lock the same master at the same moment. The guarded
      lifecycle transition admits only one, but each can write a ledger receipt (receipt ids
      include the lock time), leaving one unreferenced receipt. This was already true of
      Inngest step retries.

### 3.4 Exit gate
- Golden-file tests per template (same input → byte-identical text and hash).
- Resolver tests from a fixture release; missing field → task, never a partial document.
- FSM tests for every illegal transition; rules tests (client cannot set `executed`).
- Disclosure text present on every rendered agreement.
- Signed-in acceptance per `.agent/REAL_USER_AUTHENTICITY.md` before any "works" claim.

---

## 4. Phase P1 — Split → payout schedule routing

Goal: locked, signed splits drive a payout schedule; each run is **staged, verified, and
human-approved** before money moves (Jev p(auto)=0.10). Applies the ERROR_LEDGER
2026-07-17 escrow lesson: no Stripe mutation until every leg of the plan is proven
executable.

### 4.0 Prerequisite — close the recipient trust gap (ISSUE-1725, delivered 2026-11-28)
- Before: `stageStripePayouts` read recipients from `users/{uid}/splits`, which the owner
  client could write freely.
- Receipts cannot name payees yet (see §3.3 payee binding), so the shipped fix fails closed
  rather than paying from receipts:
  - Any `users/{uid}/splits` document → `UNVERIFIED_SPLIT_DOCUMENTS`, nothing staged.
  - Earnings grouped by normalized ISRC against `users/{uid}/admin_ledger`. A multi-holder
    or schema-invalid latest receipt holds that ISRC (`heldEarnings`). Unreceipted and
    ISRC-less earnings are staged artist-sole with warnings. More than 2,000 receipts →
    `LEDGER_SCAN_LIMIT`.
  - ISRCs are matched in memory after normalization; an exact query would fail open on a
    differently spelled multi-holder receipt.
  - `firestore.rules`: `users/{uid}/splits` is owner read/delete only.
- `users/{uid}/payouts` reviewed: display-only (dashboard aggregate), no writer; unchanged.
- Remaining: deploy rules; audit production for existing `users/*/splits` documents.

### 4.1 Data
- `users/{uid}/payout_schedules/{releaseId}` — `{ cadence: 'on_statement' | 'monthly' |
  'quarterly', minimumPayoutMicros, ledgerReceiptId, recipients: [{ payeeUid,
  shareBasisUnits, taxFormStatus }] }`.
  **As built (2026-12-03):** a release can have several tracks, each with its own receipt
  and shares, so the schedule stores `receipts: [{ masterHash, ledgerReceiptId, isrc }]`
  and the sorted `payeeUids`, not a copied share list. Shares stay on the receipts, so a
  schedule cannot drift from what was signed. `taxFormStatus` waits for payee-keyed tax
  records. Schema: `packages/shared/src/schemas/payoutSchedule.ts`. Server-only writes; creatable only from a ledger
  receipt whose every recording share line carries a `payeeUid` (§3.3). The payee's Stripe
  account is read from the payee's own user record at staging time, never copied.
- Staging replaces the §4.0 hold for ISRCs whose receipt is fully payee-bound; receipts
  without bindings keep holding.
- `calculateProvisionalAllocation` gains a `shareBasisUnits` input path (skip the
  percentage → units conversion when units are already authoritative).
- v1 pays recording-side income only. Publishing income is paid by the writer's PRO /
  administrator; publishing lines are tracked, not paid, by indii.

### 4.2 Run
1. Trigger: `royalty_ledger.updated` event or cadence schedule.
2. Stage (one Firestore transaction, before any Stripe call): allocate via BigInt
   largest-remainder; verify every positive-share recipient has a payout-capable account
   (existing `verifyStripeAccount`) and a collected tax form; carry forward below-minimum
   amounts; write `payoutBatches` `staged_pending_approval` with a batch content hash;
   record `payout.batch_staged`. Any unpayable leg blocks the whole batch.
3. Approve: new server callable `approvePayoutBatch`, modeled on
   `functions/video/approveSessionEditPlan.ts` — owner only, App Check + Arcjet, approval
   bound to the batch content hash; a changed batch invalidates the approval.
4. Execute: `createTransfer` per line with idempotency key `${batchId}:${collaboratorId}`;
   per-line results → `payout.transfer_settled|failed`; partial failure leaves the batch
   `partially_settled` and never re-pays a settled line.
- Out of scope: FX, non-Stripe rails, withholding computation (forms are collected, not
  calculated).
- **As built (steps 3 and 4, 2026-12-03):** the idempotency key is
  `${batchId}:${payeeUid}:${attempt}`, not `${batchId}:${collaboratorId}`: payees are indii
  accounts, and the attempt changes only after Stripe definitely refused. See §8.
- **As built (step 2, 2026-12-03):** one batch per owner per month (`pb_` + hash of owner
  and month), restaged until final. Carried amounts are per release and payee in
  `users/{uid}/payout_carry`. Recoupment comes from the owner's share only, using the
  amount the earnings upload already withheld. Tax readiness is read from Stripe's
  outstanding requirements, not from a separate form record. See §8.

### 4.3 Exit gate
- Property test: allocations sum to input micros for random share sets; never negative.
- Idempotency test: replayed approval/execute cannot double-transfer.
- Rules emulator: client cannot write `users/{uid}/splits`, `payout_schedules`, or
  `payoutBatches.status`.
- Stripe **test-mode** run with real test accounts; no mocked "settled" receipt cited as proof.

---

## 5. Phase P3 — Pre-release budget & break-even calculator

Goal: before release, show net break-even from labelled inputs, using the same fixed-point
math as the payout path (Jev p=0.88).

### 5.1 Pure model
- `packages/shared/src/finance/releaseBudget.ts`:
  - `ReleaseBudgetInputSchema`: cost lines `{ category: 'ads_meta' | 'ads_tiktok' |
    'ads_google' | 'artwork' | 'video' | 'distribution' | 'mastering' | 'other',
    amountMicros, source: 'actual' | 'quoted' | 'user_estimate' | 'adapter_minimum' }`;
    revenue assumption `{ perStreamMicros, source, assumptionLabel }`; recoupment terms;
    recipients in `shareBasisUnits`.
  - `computeWaterfall(input) → { totalCostMicros, recoupedAtStreams(n), breakEvenStreams,
    perRecipient[] }` with BigInt/`DecimalMoney`; no floating-point money.
  - Every output carries each input's `source`; any `user_estimate` marks the result
    `assumption_based`.
- Input sources, never invented:
  - Ad spend actuals: committed `financeRecoupmentReservations`; minimums from adapter
    `minBudgetCents`.
  - Generation cost actuals: the artist's `credit_transactions` × the purchased pack's
    `priceUsdCents`. There is no per-operation price table, so projected generation cost is
    a user input.
  - Per-stream rate: user input or the artist's own historical `earnings`; no default rate.

### 5.2 UI
- New `modules/finance/components/ReleaseBudgetPlanner.tsx` reusing `WaterfallChart.tsx`.
  `LabelDealRecoupment.tsx` and `HiddenCostHarnessPanel.tsx` move their math onto
  `releaseBudget.ts`; component-local math is deleted only after parity tests pass.
- Saved plans → `users/{uid}/budget_plans/{releaseId}` + `budget_plan.saved` event. After
  release, actuals overlay the plan from ledger events (plan vs actual, not a forecast).
- Optional Jev hint (`judgeBudgetAssumptionPlausibility`, noul): flags an input as
  implausible against the artist's own history only; never substitutes a number.

### 5.3 Exit gate
- Parity tests: new module reproduces `LabelDealRecoupment` outputs on existing fixtures.
- No floating-point money in `releaseBudget.ts` (test asserts BigInt/integer-only paths).
- UI labels every assumption source; empty state when inputs are missing (no placeholders).

---

## 6. Phase P5 — Founders onboarding, collaborator funnel, benchmarks

### 6.1 Collaborator funnel
- Extend P2's signing link: accept → collaborator account scoped to signing and payout
  onboarding → optional upgrade to a full artist workspace. `foundingArtistEvents` records
  `source: 'collaborator_signoff'`.
- Collaborator view: their agreements, share lines, payout status (read from P4 events).

### 6.2 Benchmarks (instrument now, publish later — Jev p(publish now)=0.22)
- Opt-in consent flag, versioned like `FOUNDING_ARTIST_CONSENT_VERSION`.
- Aggregation reads P4 events only: release lead time (`INGESTED` → `DISTRIBUTION_READY`),
  time to fully signed splits, ad spend vs attributed outcome bands.
- Publish guard: a metric renders only with ≥ k contributing artists (k ≥ 20, configurable)
  and no single artist > 30% of the sample; otherwise "not enough data". No synthetic or
  seeded rows.

### 6.3 Exit gate
- Consent off → zero contributed rows (test).
- k-threshold guard test; admin portal shows sample size beside every metric.

---

## 7. Scope control (Jev's top risk: scope, p=0.66)

- One phase in flight at a time; each phase = one coherent branch, locally validated,
  `/plat` GO before push.
- Phase work cards go into `.agent/test_ledger/OPEN_ISSUES_V4.md` when a phase starts, not
  all up front (except §4.0, logged immediately as a defect).
- Hard non-goals: employer-of-record, tax calculation/withholding, FX, public webhook API,
  LLM-authored legal text, auto-executing transfers, publishing-income payouts, benchmark
  publication below threshold.
- New Jev judgments: server-side via `functions/intelligence/typesafeClient.ts` following
  `functions/audit/judgments.ts` (thresholds, cooldown, heuristic fallback); renderer-side
  via `config/typesafeJudgments.ts` (`noteJudgmentFailure`). Advisory only: a judgment may
  open an administrative task; it may not change money, agreement text, shares, or lifecycle
  state.

| Phase | Depends on | Size (rough) | Highest-risk item |
|---|---|---|---|
| §4.0 splits lockdown | — | S | delivered; rules deploy + legacy-document audit remain |
| P4 events | landed master FSM | M | every emitter inside its state change's transaction |
| P2 agreements | P4 | L | clause text accuracy (owner/counsel review) |
| P1 payouts | §4.0, P2, P4 | M | idempotent execute under partial failure |
| P3 calculator | P1 math, ad adapters | M | source labelling; no invented inputs |
| P5 funnel | P2, P4 | M | consent + k-threshold correctness |

### Owner decisions needed before P2 ships
1. Clause text for each v1 template — who reviews (counsel or owner)?
2. Jurisdiction scope for v1 (US-only recommended).
3. Real PandaDoc credentials, or in-app signing only.

---

## 8. Current State

- **2026-11-28 integration:** `codex/merge-all-to-main-20261128` combines this branch with the deployment, routing-deadline, dialog-drop, and scrollbar/log/relay fixes. Full typecheck, lint (0 errors / 254 warnings), 1,724 Vitest files / 13,804 tests, 386 Firestore rules tests, and the production build passed. This is local structural/build evidence; remaining emitters, relay work, and live acceptance remain as listed below.

- **2026-11-28:** Plan authored, then verified claim-by-claim against source (`/plat`
  challenger pass). Corrections folded in: P4 reuses `musicCatalogEvents` + the delivery
  state machine; P1 sources recipients from admin ledger receipts and adds the §4.0
  splits-lockdown prerequisite; in-app signing marked net-new; DDEX validation mapped to the
  `DISTRIBUTION_READY` transition (the renderer gate is `judgeDDEXPreFlight`); payout
  approval modeled on `approveSessionEditPlan.ts`; generation-cost source corrected to
  `credit_transactions`.
- **2026-11-28 (`/middle`):** §4.0 delivered (ISSUE-1725, 🟡 PARTIAL pending rules deploy and
  legacy-document audit). Verification found that receipt `collaboratorId` is a legal name,
  so P2 §3.3 now requires payee binding and P1 §4.1 consumes it. Also fixed ISSUE-1726:
  stale duplicate MCP tool declarations in five agent definitions (squash `f59afdb8`).
  Next: §2.1 (P4 schema additions).
- **2026-11-28 (`/middle` unit 2):** §2.1 delivered — 12 event types, `payout_batch` and
  `budget_plan` entity kinds, one subject kind per new type, and cross-department routes
  (§2.1). Shared 820/820, firebase 2,549 passed, typecheck and firebase build pass. No
  emitter or relay exists yet. Next: §2.2 `recordDomainEvent` + first emitter
  (`masterFsm.transitionMasterLifecycle`).
- **2026-11-28 (`/go` unit 3):** §2.2 helper + first emitter delivered on a branch restarted from
  `main` after consolidation PR #1061. Evidence:
  - FSM/store/lifecycle tests 52/52. Mutations caught: removing the emitter fails 3 tests;
    versioning from history length fails 1.
  - Firebase project 2,560 passed; shared 820/820.
  - Firestore rules emulator 386/386, with 2 new cases: clients cannot read or write
    `musicCatalogEvents`.
  - Local-real Firestore emulator run of the real Admin SDK passed 8/8: state and event
    commit together, a colliding event id aborts the transition and leaves state
    unchanged, no-ops write nothing.

  Remaining §2.2 emitters: `ingestEarningsReport.ts`, `firestore-recoupment-ledger.ts`,
  `stageStripePayouts.ts`. Then §2.3 relay.
- **2026-11-29 (`/go` unit 4):** remaining §2.2 emitters delivered (see §2.2). Evidence:
  - Mutation checks: disabling each emitter turns its suite red (earnings 2, ledger 1,
    staging 1).
  - Two new staging tests: one commit carries job + batch + event, and a failed commit
    writes nothing.
  - Firebase project 2,563 passed.
  - Local-real Firestore emulator run (real Admin SDK `Transaction.create` and
    `WriteBatch.create`) passed 7/7.
  - Arcjet matrix regenerated (line shift only).

  Next: §2.3 relay (`domainEventRelay` → `musicEventDeliveries` → Inngest).
- **2026-11-29 (`/go` unit 5):** §2.3 relay infrastructure delivered with an empty consumer
  registry (see §2.3). Evidence:
  - Relay unit tests 13/13. Mutations caught: dropping `ALREADY_EXISTS` tolerance fails 1;
    treating permanent errors as transient fails 1.
  - Firestore rules emulator 388/388, with 2 new cases for `musicEventDeliveries`.
  - Firebase project 2,582 passed.
  - Local-real Firestore emulator with the real Admin SDK passed 5/5. Two racing workers
    produce exactly one delivery and one consumer call; a transient failure persists
    `RETRY_WAIT`.
  - Arcjet matrix regenerated (28 `index.ts` rows, line numbers only).

  Next: the owner picks the first consumer; then §2.4 exit gate.
- **2026-11-29 (`/go` unit 6):** owner approved the phone push; `master-milestone-push` delivered
  (see §2.3). Evidence:
  - Consumer tests 9/9. Mutations caught: removing the duplicate-push receipt fails 1, not
    releasing it on send failure fails 1, removing the milestone filter fails 1.
  - Firestore rules emulator 389/389, including a new `push_receipts` default-deny case.
  - Firebase project 2,591 passed.
  - Local-real Firestore emulator run (real relay, delivery ledger and receipts; push sender
    stubbed because FCM cannot run in the emulator) passed 5/5.
  - Not verified: a real push reaching a real phone. That needs the deploy plus a signed-in
    phone with the app registered.

  Next: §2.4 exit gate.
- **2026-11-29 (`/middle` unit 7):** P4 §2.4 exit gate met locally (see §2.4). Real-code
  end-to-end emulator run passed 5/5. Still unproven: trigger and Inngest wiring outside
  inline invocation, a real phone push, and production. P4 is code-complete pending merge of
  #1071.
  - Next is P2, blocked on owner decisions (resolved 2026-11-29, see §3.1):
    1. who reviews clause text;
    2. v1 jurisdiction (US-only recommended);
    3. in-app signing vs PandaDoc (current PandaDoc credentials are placeholders).

- **2026-11-30 (`/middle` unit 8):** P2 §3.1/§3.2 started: deterministic agreement engine,
  `split_sheet` v1 (draft wording), and its field resolver, all in `packages/shared/src/legal/`.
  Evidence:
  - Legal tests 18/18, including byte-exact golden text, key-order-independent hashes and
    injection resistance.
  - Mutations caught: removing the draft banner fails 1; removing the precision guard fails
    1; letting slot text keep line breaks fails 1.
  - Shared 838/838; typecheck, firebase build and lint (0 errors) pass.
  - Two defects the tests caught before commit: a slot's leading space was trimmed (ISRC
    glued to the title), and 33.33333% + 66.66666% rounded to exactly 100%. Both fixed.

  Next: §3.3 agreements collection + FSM + in-app signing (server), then remaining
  templates. The owner's wording review gates any real signing.

- **2026-11-30:** owner approved `split_sheet` v1 wording. The template is now
  `approved`/`signable`, with the wording frozen by a fingerprint test; editing a clause
  without bumping the version fails 2 tests. Legal tests 19/19, shared 839/839 at that
  point. Next: §3.3 in-app signing.

- **2026-11-30 (`/go` unit 9):** §3.3 server signing flow delivered (see §3.3). Evidence:
  - Agreement tests 10/10. Mutations caught: removing the text-hash check, the name check,
    the one-account rule or link revocation each fails 1; "executed when anyone signed"
    fails 3.
  - Rules emulator 392/392, with 3 new agreement/link cases.
  - Firebase project 2,604 passed.
  - Local-real Firestore emulator passed 5/5: two simultaneous submissions of one link
    produced exactly one signature, and the three events committed with their changes.
  - Lint caught a `256MiB` memory override that would have failed the functions deploy (a
    known ledger pattern); raised to `512MiB`.

  Next: wire executed split sheets into the split lock and payee binding, then the signing
  page.

- **2026-11-30 (`/go` unit 10):** split lock now trusts executed in-app split sheets, with
  payee binding.
  - Found and logged ISSUE-1748: the legacy lock accepted owner-set task status as
    collaborator signatures. It is now labeled owner-attested.
  - Runbook tests 17/17, with 4 new. Mutations caught: dropping the content-match check,
    falling back to legacy on mismatch, the old method label, and dropping payee binding
    (each fails 1).

  Next: re-run the lock automatically on `agreement.signed` (relay consumer), then the
  signing page.


- **2026-11-30 (`/go` unit 11):** the split lock re-runs when the last signature lands (see §3.3).
  - Consumer tests 6/6. Mutations caught:
    - accepting every event fails 1;
    - skipping a bound master fails 2;
    - allowing `/` in the release id fails 1.
  - Runbook tests 19/19, with 2 new. Removing the every-person check fails both.
  - Local-real Firestore emulator run passed 11/11, using the real agreement flow, the real
    relay with the production consumer list, and the real lock:
    - before signatures, the lock is withheld;
    - one of two signatures creates no delivery and the master keeps waiting;
    - the second signature produces one `split-lock-recheck` delivery;
    - the master reaches `ADMIN_LOCKED` with a receipt that carries both signers' uids and
      `indii-signature@v1`;
    - a master bound to another release is untouched;
    - redelivery is a no-op.
  - The first emulator run found ISSUE-1749: with no signature tasks, the legacy lock locked
    the master before anyone signed. Fixed in this unit.
  - Gates:
    - typecheck and firebase build pass;
    - shared 839/839;
    - firebase non-emulator suite 2,608 passed;
    - lint 0 errors;
    - test-quality and ledger validator clean.
  - Two firebase test files fail locally with or without this change and were not touched:
    `stripe/redirectAndSsrfSecurity` (no default app) and one `agentLoopCron` timing case.

  Next: the signing page (app route that reads the link token, shows the text, collects the
  typed name).


- **2026-11-30 (`/go` unit 12):** signing page delivered (see §3.3). PR #1071 (units 6–11) merged
  to `main` at the owner's request after CI passed on its last commit (merge `547ad5c0`).
  - Page, client and link tests 9/9. Mutations caught:
    - loading without the account check fails 1;
    - enabling Sign without consent fails 1;
    - showing internal error text fails 1;
    - putting the token in the query string fails 2.
  - Built bundle in headless Chromium: `/sign#t=…` signed out shows the sign-in screen, and
    the URL keeps the token.
  - Not verified: the signed-in page against real servers. This container has no Firebase
    keys.
  - Gates: typecheck, lint (0 errors), file-size budget, test quality, `build:studio`.

  Next: the owner's side (create the sheet from a release, issue and copy links).


- **2026-11-30 (`/go` unit 13):** owner's split sheet panel on the release page (see §3.3).
  - Panel tests 6/6. Mutations caught:
    - reissuing without confirmation fails 1;
    - cancelling without the destructive style fails 1;
    - treating a cancelled sheet as current fails 1;
    - issuing links for already-signed splits fails 1.
  - Agreement tests 11/11. Removing the cancelled-sheet restart fails 1.
  - Rules emulator: a new case shows the owner can run the release page's list query and
    other accounts and signed-out visitors cannot. Agreement rules cases 5/5.
  - Local-real Firestore emulator passed 5/5: cancel then recreate gives the same id as a
    fresh draft (version 5), earlier signatures discarded, old links dead, event ids unique,
    and the restarted sheet signs fully and executes once.
  - Gates:
    - typecheck and firebase build pass;
    - affected suites 887 passed;
    - lint 0 errors;
    - file-size, test-quality and ledger checks pass;
    - `build:studio` passes.
  - Not verified: the panel against real servers while signed in (no Firebase keys here).

  Next: P2 is code-complete for split sheets; the first real signature should be tried after
  deploy. Then the remaining templates, or P1 payout schedules from `payeeUid`.

- **2026-11-30 (`/go` acceptance follow-up):** signing units 12–13 reached `main`
  through consolidation PR #1080, commit `97538ebb476848a34ff2a5e9892ce55aa49e970e`.
  PR #1074 was closed as superseded, rather than merged separately.
  - The signing page, owner panel, signing service, agreement server implementation,
    and route/release-page wiring match #1074 head `9363d8ee1` byte-for-byte.
  - #1074's exact-head Build and Test run `46477983633` and Docs and Policy Gate run
    `46477983619` passed. Local focused signing checks passed 4 files / 26 tests;
    these are structural checks, not real-user acceptance.
  - On consolidation commit `97538ebb4`, deploy run `46491210529` passed all 20 unit
    shards, rules tests, build, staging smoke, and production deployment. The production
    job reports successful Studio Hosting, Firestore rules/indexes, and Cloud Functions
    deployment. This is deployment evidence, not proof that signing works for a customer.
  - Production UI was reached through `https://indii.music/` → its Log in destination,
    `https://app.indii.music/`, using the existing signed-in `wiil` account. No account
    was created during this run; the account's plan/tier was not established. Browser-tab
    control was unavailable, but native Chrome control worked in an isolated window.
    The existing installed Studio app showed Page Unresponsive; it was not terminated.
  - Publishing showed one release, "Assembly Line Halo". Its deployed owner panel was
    present. Clicking "Create split sheet and links" returned "The release is missing
    split details." No successful sheet creation or signing links were observed.
  - "Edit Release" opened an empty CREATE RELEASE wizard, with no existing title,
    artist or genre loaded (ISSUE-1761). It was dismissed without entering or submitting
    data. No rights-holder details, percentages, signatures, or entitlements were fabricated.
  - Genuine-account acceptance remains **BLOCKED** on the owner's actual rights-holder
    names, roles, composition and recording shares, effective date, and collaborator
    accounts (or another real release with valid splits), plus a functioning edit path
    if the chosen release needs correction. No signature, master transition, or ledger
    result was observed. The owner has been asked for the real release and split details.
  - Next: complete the release's agreed split details through the real UI, create its
    sheet, and have every holder sign through their own account (including the owner
    if named). Verify the master reaches `ADMIN_LOCKED` and its receipt carries the
    expected `payeeUid` lines. Then proceed to P1 ledger-sourced payout schedules.

- **2026-12-03 (ISSUE-1761, local):** Publishing now opens Add missing splits on the
  selected release. The release owner can complete empty share sections before
  delivery; existing sections, including legacy recording shares, are preserved.
  The save checks both sections with the signing resolver and updates the same
  release. Three local Firestore emulator cases verified persistence, repeat-save and
  lifecycle refusal, and cross-owner denial. Production acceptance still requires deployment, the genuine agreed
  shares and signer accounts, and evidence of the master lock and payee lines.

- **2026-12-03 (sandbox demo):** The Firestore emulator ran agreement creation,
  two signatures, the relay, and the master lock with demo terms and test signer
  IDs. The first signature left the master in SPLITS_PENDING with no receipt.
  The second executed the agreement and produced one ADMIN_LOCKED receipt with
  both payeeUid values. The demo invoked the backend operations directly.
  Production browser and genuine-account acceptance remain open.

- **2026-12-03 (P1 unit 1, staging to signed payees):** §4.1/§4.2 staging, on
  `claude/nice-planck-zucn3x` (draft PR #1100). The owner said the product is still in
  testing mode; no money moves in this unit.
  - Shared `allocateMicrosByBasisUnits` (`packages/shared/src/finance/allocateMicros.ts`)
    splits micros exactly by share basis units using BigInt largest remainder. A seeded
    property test (2,000 cases) checks that the legs sum to the total, none is negative,
    each is within one micro of its exact share, and zero-unit lines get nothing.
  - `stage_stripe_payouts` now routes by each ISRC's latest receipt:
    - when every recording line carries a `payeeUid`, the net is split per payee;
    - when several lines exist and any lacks a payee, it is held;
    - a negative net on a shared split is held;
    - a sole unbound line, no receipt, or no ISRC stays the owner's.
  - Recording income only.
  - **Rule (changeable, in `payeeLegsAfterRecoupment`):** recoupment comes out of the
    owner's share only, and collaborators get their full signed share.
  - Each payee's Stripe account is read from their own user record at staging time and
    verified with Stripe.
  - Any payee who cannot be paid blocks the batch (`blocked_unpayable_recipient`).
  - The batch records `recipientSource: ledger_payees`, `payeeBoundReceiptIds` and
    `recoupmentAppliedMicros`.
  - Found and fixed ISSUE-1762: staging read `stripeAccountId`, but onboarding writes
    `stripeConnectAccountId`.
  - Evidence:
    - Staging tests 17/17, 5 of them new. Six mutations were each caught: partial
      binding paid, old field only, recoupment from collaborators, partial block
      ignored, negative split paid, and a sole signed line paid to the owner.
    - Local Firestore emulator run with the real Admin SDK and the built function.
      Only Stripe's account lookup was stubbed (no Stripe key here). All 6 checks
      passed: 2/3 + 1/3 split with exact micros, a hyphenated ISRC matched, a
      half-signed split held, recoupment from the owner, one batch event.
    - The first emulator run held everything because its seed receipt lacked
      signatories. The schema rejected it and staging failed closed, as intended.
  - Not done:
    - tax-form checks (a warning only for now, since tax records are keyed by
      collaborator, not by account);
    - `payout_schedules` data and rules;
    - `approvePayoutBatch`;
    - transfers;
    - a Stripe test-mode run.

  Next: §4.1 `payout_schedules` data + rules emulator coverage, then the approve callable.

- **2026-12-03 (P1 unit 2, payout schedules):** §4.1 data, the server save, rules, and the
  owner panel, on draft PR #1100.
  - `savePayoutSchedule` callable:
    - checks App Check, a verified non-guest account, and Arcjet (the Arcjet matrix row
      is present);
    - in one transaction, requires every master linked to the release to have a ledger
      receipt that passes the schema, with every recording line carrying a `payeeUid`;
    - otherwise refuses with the reason and saves nothing;
    - keeps `createdAt` on later edits.
  - Rules: `users/{uid}/payout_schedules` is owner read, no client write. New rules tests
    also cover `payoutBatches`: the initiator can read it, but no client can change
    `status` or recipients.
  - Release page: a "Payout schedule" panel (cadence, smallest payout) under the split
    sheet panel. Dollars become exact micros with no float math.
  - Evidence:
    - save-function unit tests 7/7, with 4 mutations caught;
    - admission tests 20/20;
    - rules emulator 401/401, and an owner-write mutation was caught;
    - local Firestore emulator run with the real Admin SDK passed 5/5: save, a refusal
      while a new track is unlocked that leaves the saved schedule untouched, and a later
      save that keeps `createdAt`;
    - panel and service tests pass (publishing 79/79);
    - typecheck, lint (0 errors), `build:studio`, file-size, test-quality and ledger
      checks pass.
  - **Must land before merge:** staging does not use the schedule yet. Payouts below the
    minimum don't wait yet, though the panel says they do. Cadence doesn't trigger staging.
  - Not verified: the panel against real servers while signed in.

  Next: wire the schedule into staging (minimum + carry-forward, cadence), then
  `approvePayoutBatch`, then execution. Stripe test mode last, per the owner.

- **2026-12-03 (P1 unit 3, staging follows schedules):** §4.2 step 2, local only until pushed.
  - Staging moved out of the MCP tool into `functions/finance/payouts/`. The pure rules
    are in `payoutPlan.ts`; reads and writes are in `stagePayoutBatch.ts`. The MCP tool now
    only checks the caller and the period. Scheduled and statement triggers (unit 5) will
    call the same function.
  - One batch per owner per month, with a fixed id (`pb_…`). It can be staged again until
    it is approved; each restage bumps `revision` and records its own
    `payout.batch_staged` event. A final batch (approved, executing, settled, partly
    settled, or carried forward) is never restaged.
  - Each batch lists the earnings it uses. Earnings already in a final batch are skipped;
    a statement that arrives late goes into the next month's batch.
  - Routing per track:
    - a fully signed split pays its payees, but only if the release has a payout schedule
      naming that exact receipt; otherwise it is held (no schedule, or schedule out of
      date);
    - a split that is only partly signed, or a shared split with a negative net, is held;
    - a sole unsigned line, no receipt, or no ISRC goes to the owner.
  - Schedule terms: quarterly releases wait until March, June, September and December.
    Only whole cents are paid. Amounts under the smallest payout wait, and the sub-cent
    remainder always carries. Carried balances are kept per release and payee in
    `users/{uid}/payout_carry`, and are written only when a batch is final (for now, only
    when nothing was payable).
  - **Recoupment double count fixed.** Staging used to subtract the whole remaining
    `recoupment_balances` every month, although the earnings upload had already withheld
    it. It now uses the amount withheld for each earnings record
    (`royalty_report_claims`). That amount comes from the owner's share only;
    collaborators get their full signed share. If the owner's share can't cover it, the
    batch records a shortfall warning.
  - The batch stores a content hash over the legs, recipients, carries and earnings ids,
    for approval to bind to. Staging re-checks carries and final batches inside its
    transaction and refuses (`STAGING_RACE`) if either changed.
  - Payee readiness: the Stripe account must accept transfers and have nothing past due or
    currently due. That is assumed to include tax details (Stripe collects the TIN during
    onboarding); confirm in the Stripe test-mode run. Any unpayable payee blocks the batch.
  - Evidence:
    - plan rules 9/9, including 500 random rounds where no micro is lost or created;
    - staging 9/9 against an in-memory Firestore; MCP wrapper 9/9; Stripe account readiness
      and the ISSUE-1762 field fallback 8/8;
    - 7/7 rule mutations caught;
    - local Firestore emulator run with the real Admin SDK: March below the minimum
      carried 80.00 after 20.00 recoupment; April paid owner 100.00 and payee 80.00, used
      only April's earnings, recorded its event, restaged to revision 2 with the same
      hash, and refused March as final;
    - firebase + shared 3,498 passed; typecheck, lint (0 errors), file-size, test-quality
      and ledger checks pass.
  - New error-ledger entry: VITEST_HOOK_RETURNS_FUNCTION.
  - Not done: approval and transfers (unit 4), scheduled and statement triggers (unit 5),
    the owner review screen (unit 6), the Stripe test-mode run (last, per the owner).
    `payout_carry` has no rules entry yet (default deny); unit 4 adds owner read.

  Next: `approvePayoutBatch` bound to the content hash, then idempotent transfers.

- **2026-12-03 (P1 unit 4, approval and transfers):** §4.2 steps 3 and 4. Server only; no
  screen yet.
  - `approvePayoutBatch` callable (App Check, verified non-guest account, Arcjet; matrix
    row added). The owner sends the batch id and the content hash they reviewed.
  - Approval refuses, changing nothing, when:
    - the hash differs from the staged one, or the stored batch no longer matches its
      own hash;
    - the batch isn't `staged_pending_approval` (blocked, or nothing was due);
    - Stripe, asked again, says a payee can't be paid now, or a payee's account changed
      since staging;
    - carried balances changed since staging;
    - another final batch already paid one of its earnings.
  - On approval, in one transaction: status `approved`, each payee's transfer recorded in
    cents, carry-outs committed, `payout.batch_approved` recorded. Someone else's batch
    reads as missing.
  - Transfers (`executePayoutBatch`), owner first, one payee at a time:
    - each payee is claimed in a transaction first; a claim expires after 2 minutes;
    - Stripe idempotency key `${batchId}:${payeeUid}:${attempt}`. The attempt goes up
      only after Stripe definitely refused, when no transfer exists;
    - after an unknown outcome (timeout, network, Stripe 5xx), the next run looks the
      transfer up by transfer group and metadata before sending, because Stripe keeps
      idempotency keys for only 24 hours;
    - `payout.transfer_settled` / `payout.transfer_failed` per payee; batch status
      `executing`, `partially_settled` or `settled`;
    - calling approve again with the approved hash retries anyone not yet paid. A paid
      payee is never paid twice.
  - Rules:
    - `payoutBatches` is readable by the owner it pays (`artistId`) as well as its
      initiator, so a batch an admin staged is visible to its owner;
    - `users/{uid}/payout_carry` is owner read, no client write.
  - Evidence:
    - approval and transfer tests 14/14, with 11/12 mutations caught. The survivor is a
      duplicate hash check that the transaction repeats;
    - admission 23/23;
    - rules emulator 404/404, and a carry-write mutation was caught;
    - local Firestore emulator run with the real Admin SDK passed 11/11, with Stripe
      replaced by a stand-in. It covered:
      - a wrong hash refused;
      - approval, with sub-cent remainders carried;
      - a lost Stripe response recovered by lookup, with exactly two transfers;
      - a third run that sent nothing;
      - a paid month refused for restaging;
    - firebase + shared 3,523 passed; typecheck, lint (0 errors), file-size, test-quality
      and ledger checks pass.
  - Not verified, needs the Stripe test-mode run:
    - real transfers;
    - Stripe's error types for a refused transfer (for example insufficient platform
      balance);
    - whether a Connect account with nothing due really has its tax details;
    - `transfers.list` filtering by transfer group.
  - The platform's Stripe balance must hold the money before transfers. Funding it is not
    built.

  Next: unit 5, monthly and on-statement staging triggers.

- **2026-12-03 (P1 unit 5, staging triggers):** §4.2 step 1.
  - **One staging function holds the Stripe key.** Every trigger records a request at
    `users/{uid}/payout_stage_requests/{id}` (one per source; a repeat adds nothing).
    `onPayoutStageRequestCreated`, the only staging function that binds
    `STRIPE_SECRET_KEY`, stages the batch and writes the outcome on the request: staged,
    nothing to stage, refused (with the code), or failed. Rules: owner read, no client
    write.
  - **ISSUE-1763 found and repaired.** `mcpEndpoint` never had the Stripe key, so every
    MCP-staged batch came out blocked. The MCP tool now queues a request and returns
    `queued`, with the request and batch paths. The Finance agent's declaration matches
    (it gained the optional `idempotencyKey`).
  - **On statement:** a relay consumer on `royalty_ledger.updated` requests staging of the
    current month for owners with at least one release paid on each statement. Allocation
    (`calculateRoyaltyAllocations`) now records a second `royalty_ledger.updated` event
    (`:2`, `stage: allocated`), once per statement. Staging therefore runs again once
    recoupment has been withheld.
  - **Monthly:** `stageMonthlyPayouts` runs at 05:23 UTC on the 3rd. It requests staging of
    the month that just ended for every owner with a payout schedule, found from the
    schedules' document paths and paged 500 at a time. Quarterly releases still wait
    inside staging.
  - **Earnings that allocation hasn't seen yet wait** while the owner still has a positive
    recoupment balance. Otherwise the owner would be paid before costs are withheld.
    Waiting earnings stay unpaid and are picked up later; the batch records
    `awaitingAllocationNetMicros`. With nothing left to recoup they are paid.
  - Evidence:
    - request and trigger tests 8/8; staging 10/10; MCP wrapper 8/8;
    - allocation event once per statement (tests);
    - 10/10 mutations caught, after adding the second-statement test that a survivor
      showed was missing;
    - rules emulator 405/405;
    - local Firestore emulator runs with the real Admin SDK:
      - 601 owners found across three pages of 1,203 schedules; a monthly rerun requested
        nothing new (real `ALREADY_EXISTS`);
      - before allocation, with costs owed, statement staging staged nothing;
      - allocation run twice recorded one event;
      - the request after allocation staged the batch with recoupment taken once;
    - firebase + shared 3,531 passed; renderer agent tests 2,465 passed; typecheck, lint
      (0 errors), file-size, test-quality and ledger checks pass.
  - Not verified:
    - the deployed triggers;
    - the relay delivering to the new consumer in production;
    - Cloud Scheduler firing.

  Next: unit 6, the owner's payout review and approve screen in Finance.

- **2026-12-03 (P1 unit 6, owner review and approve screen):** §4.2 steps 2–3 in the UI.
  P1 code is complete; only the Stripe test-mode run remains.
  - **Finance → Royalties → Payouts.** `PayoutBatchesPanel` lists the owner's batches,
    newest month first. Each shows who gets what this time, why anything waits (quarter
    end, below the minimum, under a cent, negative balance), what is held and why, the
    costs that came out of the owner's share, and earnings still waiting on allocation.
  - **Approve** appears only on a staged batch. It confirms the total, the number of
    people and the month, then calls `approvePayoutBatch` with the content hash of the
    figures on screen. A batch that changed in between is refused, and the server's
    reason is shown. **Send unpaid payments** appears on approved, executing and partly
    paid batches. It reuses the approved hash, so settled payees are never paid again.
    Each payee shows its transfer state and any Stripe error.
  - Staging now stores `payeeNames` on the batch (payee to signed collaborator name)
    for display only. It is not part of the content hash.
  - Reads go through `services/finance/PayoutBatchService.ts`, never Firestore in the
    component. Internal error text is never shown. Owners read their batches through
    the existing `artistId` rule.
  - Evidence:
    - service parser tests 13/13; panel tests 8/8; payout functions 49/49;
    - finance + i18n renderer tests 137 passed;
    - firebase + shared 3,531 passed;
    - typecheck, lint (0 errors), file-size, test-quality and ledger checks pass;
    - `build:studio` succeeds.
  - Not verified:
    - the screen in a browser with a real signed-in owner and real batches;
    - real Stripe transfers;
    - Stripe error types and wording;
    - whether Stripe's requirements cover tax details;
    - `transfers.list` filtering by transfer group;
    - funding the platform balance (not built).
    All of this needs the Stripe test-mode run.

  Next: the Stripe test-mode run, when the owner has the Stripe test keys. Then P3.

- **2026-12-03 (P3 unit 1, shared budget model):** §5.1. Work card ISSUE-1767 (first logged as ISSUE-1764, renumbered after main used that ID).
  - **`packages/shared/src/finance/releaseBudget.ts`.**
    - `ReleaseBudgetInputSchema`:
      - cost lines carry a category, an optional label, whole micros and a source
        (`actual`, `quoted`, `user_estimate` or `adapter_minimum`);
      - the per-stream rate carries a source (`artist_history` or `user_estimate`) and a
        label, and there is no default rate;
      - recipients use share basis units, with exactly one owner;
      - recoupment is `owner_share`, the only rule the payout path implements.
    - `computeWaterfall`:
      - returns the total cost, costs by source, and the basis (`assumption_based` when
        any input is an artist estimate, with a list of the estimates);
      - break-even is the fewest streams at which the owner's exact share covers the costs
        (BigInt ceiling division). The payout allocator agrees at that count;
      - `recoupedAtStreams(n)` gives each recipient's share, recouped and paid amounts.
        Collaborators are paid in full from the first stream.
    - `recoupmentProgress` and `recoupmentTotals` replace the label-deal screen's float
      math.
  - **Label-deal screen** now computes on whole micros. One visible change: an
    over-recouped total used to read "-50% remaining" and now reads "0% remaining".
  - **Decisions against the plan text:**
    - `HiddenCostHarnessPanel` is left as it is. Its math is time value and mileage, lives
      in `hiddenCostHarnessService` rather than the component, and is not release-budget
      math.
    - Actual generation cost per release cannot be attributed, because credit
      transactions carry no release ID. It stays an artist estimate.
  - Evidence:
    - model tests 30/30, including 1,000 seeded budgets and 2,000 seeded parity cases
      against the old screen math;
    - a source scan finds no float rounding or parsing in the module;
    - 3/3 mutations caught;
    - label-deal tests 7/7; the new over-recouped test fails on the old screen.

  Next: unit 2, the `saveBudgetPlan` callable, `budget_plans` rules and the
  `budget_plan.saved` event.

- **2026-12-04 (P3 unit 2, saving plans):** §5.2, saved plans.
  - **`saveBudgetPlan` callable**, with App Check, a verified non-anonymous account and
    Arcjet `verified-free`.
    - It validates the budget with the shared schema and stores
      `users/{uid}/budget_plans/{releaseId}` (`budget-plan.v1`): the budget, a summary
      (basis, total cost, break-even, number of estimates), a content hash and a revision.
    - It records `budget_plan.saved:{releaseId}:{revision}` in the same transaction.
  - **Saves are safe to repeat.**
    - A save with identical content and title records nothing.
    - `expectedRevision` refuses a save over a plan that changed since it was loaded
      (`aborted`).
  - **The release ID is a validated key under the caller's own path**, not checked
    against the catalog. A budget comes before the release, and release records are
    split across organization-keyed collections.
  - **Rules:** `budget_plans` is owner read, no client write.
  - Evidence:
    - save tests 11/11; admission tests 26/26;
    - rules emulator 407/407;
    - local Firestore emulator run with the real Admin SDK:
      - first save revision 1, break-even 416,667 streams;
      - identical re-save unchanged;
      - a stale save refused;
      - of two concurrent saves from revision 1, exactly one won;
      - two events recorded;
    - firebase + shared 3,575 passed;
    - typecheck, lint (0 errors, after raising memory to 512MiB: the runtime check caught
      256MiB as below cold start), file-size, test-quality and ledger checks pass.
  - Not verified: the deployed callable.

  Next: unit 3, the planner screen in Finance.
- **2026-12-04 (P3 unit 3, planner screen):** §5.2 screen, Finance → Spending → Release
  Budget.
  - **The artist picks a release** from their catalog. With no releases, the screen
    points to Publishing.
  - **It loads the saved plan.** A stored plan that fails validation is reported, not
    shown.
  - **Costs:**
    - Each cost line has a category, a note, an amount and a source (paid, quoted, your
      estimate, platform minimum).
    - On ad lines, "Use $1.00 minimum" fills the platforms' $1.00 floor (moved from the ad
      adapter to `@indii/shared`) as `adapter_minimum`.
    - Typing over that amount turns the source back to an estimate.
  - **Per-stream rate:** there is no default.
    - Either the artist's own statements (exact net micros ÷ streams from `earnings`,
      rounded down, with records, unreconciled count and truncation named), or the
      artist's estimate with a required basis.
  - **Splits:** the owner and named collaborators, shares to exactly 100%.
  - **Result:**
    - the basis badge, every assumption, total cost, costs by source, break-even streams,
      and who gets what at break-even;
    - collaborators are paid from the first stream, costs come from the owner's share;
    - with inputs missing, it lists what is still needed instead of showing numbers.
  - **Save** sends `expectedRevision`, and server refusals are shown in plain words.
  - **Exact money text:** `parseUsdToMicros` / `parsePercentToBasisUnits` /
    `formatUsdMicros` in `@indii/shared` (string → integer, no floats). The payout
    screen now uses the same formatter.
  - Evidence:
    - shared money 87 + finance renderer 164 tests (planner screen 9, form 9, service 6);
    - firebase + shared 3,621 passed; i18n keys pass;
    - typecheck, lint (0 errors), file-size, test-quality, ledger and `build:studio` pass.
  - Not verified: the screen against a real signed-in account.

  Next: unit 4, plan vs actual after release.
- **2026-12-04 (P3 unit 4, plan vs actual):** §5.2, after-release overlay.
  - **`getReleaseBudgetActuals` callable** (App Check, verified non-anonymous account,
    Arcjet `verified-free`; reads only). It requires a `proprietaryIngestionReleases`
    record owned by the caller; otherwise it answers `not_found` and reads nothing else.
  - **Ad spend:**
    - read from the caller's `ad_spend.committed` events for that release ID
      (server-only events, single-field query, release filter in code);
    - split by platform from the `financeRecoupmentReservations` receipts when they belong
      to the caller and add up to the committed amount; a one-platform event is
      attributed directly; anything else is reported as unattributed.
  - **Earnings:** matched on the release's ISRCs (`metadata.isrc`, `metadata.tracks[].isrc`,
    `assets.isrc`).
    - Earnings `releaseId` is the track's UPC or track ID, not the Publishing release ID,
      so ISRCs are the join.
    - It reports streams, exact net micros, records, unreconciled count and a truncation
      flag.
  - **Shared `comparePlanToActuals`** (integer-only) sets the plan beside the actuals:
    - planned vs committed ad spend by platform;
    - streams against break-even;
    - the owner's share of actual net (split by the payout allocator) against the plan's
      costs.
  - **Screen:** an "After release: plan vs actual" panel, loaded on request.
    - It names its caveats: committed budget is not platform-reported delivery;
      unreconciled lines; no ISRC on record; truncated reads.
    - It can replace the plan's ad lines with committed spend as paid lines.
  - **Not built:** the optional Jev plausibility hint (advisory only).
  - Evidence:
    - shared actuals 7/7; server 6/6 + admission 29/29; panel 4/4, form 13/13,
      service 7/7;
    - local Firestore emulator with the real Admin SDK, creating ad spend through the
      ledger's own reserve and commit:
      - Meta $45.00 across 2 campaigns and TikTok $20.00;
      - another release's $9.00 excluded;
      - earnings $420.123456 over 120,000 streams on 2 ISRCs;
      - someone else's release `not_found`;
    - firebase + shared 3,637 passed; finance renderer 171 passed;
    - typecheck, lint (0 errors), file-size, test-quality, ledger and `build:studio` pass.
  - Not verified:
    - the deployed callables;
    - the screen with a real signed-in account.

  P3 is code-complete on the branch. Next:
  - deploy, then a real-account check of the planner;
  - the Stripe test-mode run for P1 (owner's Stripe test keys);
  - then P5.
- **2026-12-04 (P3 merged):** PR #1106, squash `7d2e00ff` on `main`. Deploy and the
  real-account check are still open.
- **2026-12-04 (P5 started, work card ISSUE-1768):** §6. Two task branches from `main`:
  `claude/p5-collaborator-funnel` (§6.1) and `claude/p5-benchmarks` (§6.2), each landing
  on its own.
  - **Benchmark publish guard** (`packages/shared/src/benchmarks/benchmarkGuard.ts`, on
    `claude/p5-benchmarks`):
    - a metric publishes only with at least 20 contributing artists (configurable
      upward, never lower) and no artist above 30% of observations; otherwise it reads
      "not enough data";
    - quartiles are nearest-rank integers;
    - `BENCHMARK_CONSENT_VERSION = '2026-12-04'`;
    - 6 tests; no data source wired yet.
  - **Unit 1, collaborator index at signing.** Signing another artist's sheet also writes,
    in the same transaction:
    - `users/{signerUid}/collaborations/{ownerUid}_{agreementId}` (pointers and song
      title; the agreement's live status and share lines stay in the owner's record);
    - once per account, `foundingArtistEvents/{signerUid}_collaborator_signoff` with
      `source: 'collaborator_signoff'`, `invitedByUid` and the agreement id, no names.
    - An owner signing their own line records neither.
    - Rules: the signer reads the index; no client writes; the event stays server-only.
  - Evidence:
    - agreements 15/15 (4 new);
    - rules emulator 409/409 (2 new);
    - local Firestore emulator with the real Admin SDK: one collaborator signed two sheets
      and got two index entries and one attribution event with a Firestore `Timestamp`;
      the owner's own signature recorded nothing.
  - Code found on the way, for the next units:
    - signers cannot read what they signed;
    - the signing page ends at "Signature recorded";
    - a signed-out visitor to `/sign#t=` gets the login form with no sign-up path, and the
      URL hash can be dropped;
    - `createStripeConnectAccount` returns to `/finance/stripe/{refresh,success}`, which no
      route handles;
    - payout events name the payee only on `payout.transfer_*`;
    - master lifecycle events carry no release link.

  Next: unit 2, the collaborator view data.
- **2026-12-04 (P5 unit 2, collaborator view data):** `getCollaboratorView` callable on
  `claude/p5-collaborator-funnel` (App Check, verified non-anonymous account, Arcjet
  `verified-free`; reads only; no input names another account).
  - **Agreements:** each index entry is read live from the owner's agreement. One shows
    only while the agreement still carries this account's signature; otherwise it reads
    `cancelled` (also after a restart, which clears signatures) or `unavailable`.
    - The caller's own share lines only, plus signed and total counts.
    - The exact signed text only for the one agreement asked for.
  - **Payouts:** the owners' `payout.transfer_*` events where `details.payeeUid` is the
    caller (single-field query on the nested field).
    - One line per batch; a settled retry wins.
    - No error text, no other payees.
    - Each line is labelled with the songs the caller signed for that artist.
  - **Payout account:** linked or not, from the login's own profile; linked is not
    verified.
  - Response shape: shared `CollaboratorViewSchema` (`packages/shared/src/legal/collaboratorView.ts`).
  - **Not built:** money held for a collaborator who has no payout account. Held amounts
    sit on the batch record, not in any payee event.
  - Evidence:
    - view 7/7;
    - admission 19/19 for all six agreement callables (none had admission tests before);
    - local Firestore emulator with the real Admin SDK: two signed sheets in effect with
      share lines; one settled payout after a failed attempt; another payee's transfer
      excluded; the owner's own account shows no collaborations;
    - firebase + shared 3,667 passed; typecheck, lint, file-size, test-quality pass;
      Arcjet matrix regenerated (232 declarations, all guarded).

  Next: unit 3, the collaborator screen.
- **2026-12-04 (P5 unit 3, the collaborator's page):** on `claude/p5-collaborator-funnel`.
  - **`/collaborations`** (standalone module `collaborations`, "Your Split Sheets"):
    - payout account, then the split sheets signed (status, own shares, signed text on
      request), then payouts (sent or failed), then "Set up my artist workspace" (opens
      onboarding);
    - built only from `getCollaboratorView`.
  - **Payout setup:**
    - `createStripeConnectAccount` takes `returnTo: 'collaborations'` from a fixed
      allowlist (own-property check, so `constructor` and URLs are refused); default
      return pages are unchanged;
    - the client follows only `https://*.stripe.com` links;
    - `?payouts=return|refresh` is explained on return.
  - **After signing:**
    - `signAgreement` returns `collaborationId` for collaborators only;
    - the signing page then offers "See your split sheets and payouts";
    - an owner signing their own line still just closes the page.
  - **Signed out:** the sign-in form on `/sign#t=` or `/collaborations` says why it is
    there (`authContextNotice`).
  - Evidence:
    - collaborations page 7/7, service 4/4, signing page 5/5, auth notice 2/2;
    - Stripe return pages 2/2 in `stripeAdmission`; legal + Stripe 198 passed;
    - renderer legal 101 passed; core + locales 544 passed;
    - typecheck, lint (0 errors), file-size, test-quality pass; `build:studio` passes
      (`CollaborationsPage` 9.77 kB chunk).
  - Not verified:
    - any of it with a real signed-in collaborator;
    - whether email verification and Google sign-in keep the `#t=` code through sign-up;
    - the Stripe leg (owner's test keys).
  - Not built:
    - money held for a collaborator with no payout account;
    - sending a returning collaborator-only account to this page instead of the studio.

  §6.1 is code-complete on the branch. Next: §6.2 on `claude/p5-benchmarks`.
- **2026-12-04 (P5 units 4–5, benchmarks):** §6.1 merged as #1114 (squash `c9f71a84`). §6.2–6.3
  on `claude/p5-benchmarks`, PR #1115:
  - Consent: `benchmarkConsents/{uid}` plus history, server-only and versioned; the report
    selects on `countingVersion`, so opted-out and old-version artists are never read.
  - `getBenchmarkReport` (admin only; k from `BENCHMARK_MIN_ARTISTS`, floor 20) reads P4 events
    only: release lead time, time to fully signed, committed ad spend per release.
  - Settings → Privacy opt-in toggle; Founders Portal Benchmarks tab with the sample size beside
    every metric.
  - Evidence:
    - §6.3 exit-gate tests: consent off makes no event reads and zero rows; k published at 20,
      withheld at 19 and under a configured 25; a configured 3 is raised to 20; the 30% guard;
      no uids in the output;
    - Firestore emulator run with real transactions and queries: zero rows, publish at 20,
      one opt-out drops below k;
    - rules emulator 408/408; firebase + shared 324 files; admin-dashboard 113 tests;
      renderer PrivacySection 6/6; typecheck, lint, file-size, test-quality, `build:studio`;
      CI green on `5474733e`.
  - Not built: ad spend against attributed outcome bands (no per-release outcome event); the
    report lists it under `notYetMeasured`.
  - Not verified: deploy, real accounts.

  P5 is code-complete once #1115 merges. Remaining across the plan: deploys, real-account checks,
  and the Stripe test-mode run with the owner's test keys.
- **2026-12-04 (P5 gaps 1–3):** Owner direction: finish what was left as "not built".
  - Gaps 1–2 are on `claude/p5-collaborator-gaps`, PR #1119:
    - the collaborator page shows money waiting on their payout setup, from `payout.batch_staged`
      payee readiness;
    - an account created from a signing link opens on `/collaborations`.
  - Gap 3, ad spend against outcome bands, is on `claude/p5-benchmarks` (#1115):
    - `ad_spend.committed` now carries the promoted ISRC;
    - each statement's ingest event now carries net micros per ISRC;
    - metric `ad_outcome_band` bands earnings since the first commitment against committed spend,
      in the same currency, for campaigns at least 90 days old;
    - band names only, behind the same guard; the consent text names it.
  - Evidence: firebase + shared 327 files, admin-dashboard 113 tests, renderer settings 63,
    typecheck, lint, file-size, test-quality. A Firestore emulator run through the real
    ad-commit and statement-ingest code: nothing before 90 days, published at 20 artists, no ids
    or ISRCs in the report, one opt-out drops below k.
  - Not covered: campaigns and statements recorded before their events carried ISRCs. The report
    states this.
  - Statement ingest matches tracks only by the hyphen-free ISRC as stored. That is existing
    behavior, noted and unchanged.
- **2026-12-04 (local test-user pass, sign-up fixes; PR #1119):**
  - **Pass 1:** Firebase emulators + the real UI on a local-only merge of `main`, #1115,
    #1119 and #1121. Test users were created through Create Account and verified through
    the emulator's link.
    - Passed: sign-up and verification; P3 planner empty state and the hint's silence
      without statement history; P1 payout review empty state.
    - Blocked: every Arcjet-protected callable returned 503 (no `ARCJET_KEY` locally),
      so split-sheet creation, `/collaborations` data, saving a plan, plan vs actual,
      benchmark consent and the audio upload could not complete.
    - Failed: a signing-link account reloaded at `/` opened the dashboard (gap 2).
  - **Root causes, fixed on `claude/p5-collaborator-gaps`:**
    - ISSUE-1781: the sign-up stub was read as a stored profile, so no profile was created
      for new email accounts (no Onboarding, no `homeModule`); the live listener dropped
      the profile id (uploads asked to sign in again, saves skipped); earnings subscribed
      as `'pending'`.
    - ISSUE-1782: no verification email at sign-up; a verified address kept getting 401
      until sign-out because the cached token still said unverified.
  - **Pass 2 (fix `fc336fb0`, new users artist2 and collab2), all pass:**
    - A: a new artist lands on Onboarding (`isNewProfile` true, profile id set).
    - B: a `VERIFY_EMAIL` code exists 3 s after Create Account, without Resend.
    - C: after opening the link and reloading (no sign-out), calls pass the verified-user
      check and reach Arcjet (503), including `getCollaboratorView`.
    - D: the profile id survives the listener; the WAV upload no longer asks to sign in
      again and stops at `processAudioIngestion` 503; zero "Unauthorized subscribe to
      earnings".
    - E: an account created on `/sign#t=…` opens `/collaborations` on a fresh load of `/`;
      its stored document has `id`, `homeModule: "collaborations"` and the original terms
      record.
    - F: a returning account is not sent to Onboarding again.
  - Unit evidence: renderer `core`, `providers`, `legal`, `onboarding`, `publishing`,
    `settings`, `services/storage`, `utils`: 151 files, 924 tests; typecheck, eslint,
    file-size, test-quality and ledger check pass.
  - Local setup notes: `firebase-tools` sends emulator traffic through `HTTPS_PROXY` and
    ignores `NO_PROXY`, so start the emulators with the proxy variables unset; the
    Publishing wizard needs the `VITE_INGESTION_*` variables (it fails closed by design).
  - Still open: everything behind Arcjet needs either a real key locally or the production
    pass after deploy; the Stripe leg waits for the Stripe test-mode run.
- **2026-12-04 (P3 gap, Jev plausibility hint, §5.2):** on `claude/p3-plausibility-hint`.
  - `judgeBudgetAssumptionPlausibility`, in `config/budgetAssumptionJudgments.ts`, uses one `noul`
    question.
  - It compares the artist's own per-stream estimate only with their own statement rate, and only
    with at least 1,000 streams of history.
  - Deterministic baseline: an estimate 3× or more away from that rate is flagged. Jev refines it:
    at least 0.7 flags, at most 0.3 clears, failures keep the baseline. It is advisory: the
    planner shows a hint beside the artist's own rate and saves their number as typed.
  - Evidence: module tests 6/6; planner tests 10/10, including the hint and the unchanged saved
    rate; typecheck, lint, file-size, test-quality.
  - Live Jev, sent the module's exact question against a 250,000-stream history at $0.004:
    - 5× higher, "My guess": noul 0.90 (flags);
    - 4× lower, "My guess": 0.90 (flags);
    - 2.25× higher with a sync-fee reason: 0.51 (baseline holds, no hint);
    - 1.1× higher: 0.37 (no hint).
    Answers arrive as `{type: 'noul', noul}`, which the parser reads.
  - Not verified: the deployed `typesafeJudge` path from the app, and real accounts.
- **2026-12-05 (P1 gap 5, funding collaborator payouts):** on `claude/p1-batch-funding`, ISSUE-1783.
  - Owner decisions: the artist keeps their own share (their distributor already paid
    them), and pays collaborators' shares by card with Stripe's fee added on top, so each
    collaborator receives exactly their signed share.
  - Staging marks the owner `kept_by_owner` (no Stripe account needed); approval records
    the owner as `kept` and stores `funding` (owed cents, card processing, total).
  - `createPayoutFundingCheckout` opens Stripe Checkout; the webhook's
    `recordPayoutBatchFunding` re-reads the session from Stripe and marks the batch
    funded only on an exact match (else `mismatch`, nothing sent);
    `onPayoutBatchFunded` sends the transfers, each with the funding charge as
    `source_transaction`. Execution refuses until funded.
  - Finance panel: "Kept by you", "Pay collaborators $X + $Y card processing", the
    return notice, a mismatch warning.
  - Known limits: fees above 2.9% + 30¢ are absorbed by indii; no automatic reversal
    if the funding charge is refunded or disputed after transfers; a duplicate paid
    session is flagged for a refund by hand; USD only.
  - Not verified: any real Stripe call (Checkout, `latest_charge`,
    `source_transaction` transfers). This is the Stripe test-mode run, still last.

---

## 9. Critical files

- Events: `packages/shared/src/schemas/{musicEvent,musicEventDelivery}.ts`,
  `packages/firebase/src/functions/music/canonicalMusicCatalogStore.ts`,
  `packages/firebase/src/functions/audit/masterFsm.ts`,
  `packages/firebase/src/functions/orchestration/inngest.ts`,
  `packages/firebase/src/functions/webhooks/dispatcher.ts`
- Agreements: `packages/firebase/src/legal/{exportSplitSheet,digitalSignature,pandadocProxy,pandadocWebhook}.ts`,
  `packages/firebase/src/mcp/tools/registerSplitSheet.ts`,
  `packages/renderer/src/services/legal/DigitalSignatureService.ts`,
  `packages/renderer/src/modules/legal/components/SplitSheetGeneratorModal.tsx`,
  `packages/shared/src/schemas/{adminLedger,administrativeTask}.ts`,
  `packages/shared/src/distribution/ddexBuilder.ts`,
  `packages/firebase/src/functions/audit/{masterIngestionRunbook,judgments}.ts`
- Payouts: `packages/shared/src/finance/shareUnits.ts`,
  `packages/firebase/src/functions/finance/calculateRoyaltyAllocations.ts`,
  `packages/firebase/src/mcp/tools/stageStripePayouts.ts`,
  `packages/firebase/src/stripe/{connect,splitEscrow}.ts`,
  `packages/firebase/src/functions/video/approveSessionEditPlan.ts`,
  `packages/firebase/firestore.rules` (`users/{uid}/splits`, `users/{uid}/payouts`,
  `payoutJobs`, `payoutBatches`)
- Calculator: `packages/shared/src/foundry/DecimalMoney.ts`,
  `packages/shared/src/schemas/creditWallet.ts`,
  `packages/firebase/src/subscription/deductCredits.ts`,
  `packages/firebase/src/execution/ad-adapters/*.ts`,
  `packages/firebase/src/orchestration/marketing/firestore-recoupment-ledger.ts`,
  `packages/renderer/src/modules/finance/components/{LabelDealRecoupment,WaterfallChart,HiddenCostHarnessPanel}.tsx`
- Funnel: `packages/firebase/src/foundingArtist/*.ts`,
  `packages/admin-dashboard/src/components/modules/FoundersPortal.tsx`
- Jev: `packages/firebase/src/functions/intelligence/typesafeClient.ts`,
  `packages/renderer/src/config/typesafeJudgments.ts`
