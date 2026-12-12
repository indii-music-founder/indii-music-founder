# indii — Connect what's built, then grow

**Living plan.** Audited 2026-12-03 at `66a8645ac`..`5d585ec57`. Agent-neutral: any agent may pick up a slice. Update §10 (Current State) before ending any session that touches this work.
**Ledger:** every item is in `.agent/test_ledger/OPEN_ISSUES_V4.md` under "Connect-and-grow audit — 2026-12-03" (ISSUE-1424, ISSUE-1828 and the entries that follow it), each with `Depends on:` where it applies.

## 1. Goal

indii has no paying members yet. This plan does two things:

1. **Grow** — four features built from existing parts: two bring artists in (A, B), two keep them (D, E).
2. **Connect** — wire the pieces that were built but never connected, starting with the ones that make a claim in the app untrue today.

No new modules. Nothing is deleted without the owner's say (CLAUDE.md §7).

## 2. How the gaps were found, and limits

All read-only static checks, run 2026-12-03:

| Check | Result |
|---|---|
| Every server export → a reference outside `packages/firebase` | 280 exports; 36 callable or HTTP functions have none (webhooks and hosting rewrites are expected; the rest are in §6) |
| Every client `httpsCallable` name → a server export | 177 names, all exist — but two call the wrong function (§6.0, T8) |
| Client service wrappers around callables → any caller | 251 wrappers; 10 never called (§6.1 T11) |
| Agent tool grants → an implementation | 211 granted tools, all implemented |
| Collections the client touches → a security rule | 70 top-level and 86 per-user collections, all matched |
| Stub markers (`not implemented`, `coming soon`, empty click handlers, fabricated numbers) | few; listed in §6.1 |
| Every `indii.music` / `app.indii.music` link in code → a page that handles it | three dead ends (T12–T14) |
| Multi-field queries → a declared index | 108 indexes declared; 7 queries have none (T15) |
| On-screen copy rules (`npm run check:user-copy`) | passes, 705 components |
| Import graph for the landing site and the desktop main process | landing: 1 unmounted component (T17); desktop: only test harness files |
| Import graph from `renderer/src/main.tsx` | **224 files (~29,300 lines) nothing reaches** |
| Import graph from `firebase/src/index.ts` | 14 files never deployed |
| Each `packages/shared/src` module → use outside `shared` | 13 modules (2,443 lines) used only by their own tests |
| Each of 28 domain event types → a producer | 16 have none (claims events do have one) |
| Each `judge*` → a caller | 38 of 96 never called |
| Each agent-card capability → code | 21 of 25 have none |
| Desktop bridge handlers ↔ preload ↔ renderer | matched; `probe-media` has no bridge; `computer:click/key/scroll` have no handler |

Limits: a file loaded by a computed path would look unused (one `import.meta.glob` site: `services/agent/skills/ProductSkillRegistry.ts`). Some unreachable files are older versions that were replaced. Every group in §6.2 needs a connect-or-retire decision.

## 3. Order of work

| Phase | What | Why here |
|---|---|---|
| 0 | **Fix the Founders checkout (§6.0)**, then its dry run (`roadmap.md:63`) · ledger entries · connectedness ratchet (§7) | as wired today the first sale cannot complete; stop new orphans landing |
| 1 | Truth and safety fixes T1–T7 (§6.1) | small; each is a false claim or an open door today |
| 2 | Track A ∥ Track B | acquisition and growth |
| 3 | S0 monthly statements → Track C | C, D and E all read S0 or C |
| 4 | Track D ∥ Track E · remaining §6.2 groups | retention; needs data from 2–3 |

Shared-file rules: `firestore.rules` and both `index.ts` files are edited one slice at a time. `domainEventRelay.ts` is touched by C4 only. `ingestEarningsReport.ts`: S0, then C3c. `musicEvent.ts`: no slice changes it.

## 4. Growth tracks

### Track A — Scan your real catalog

New `/scan` page. `ArtistPassportPage.tsx` is at its 1,060-line allowlist cap and cannot grow; the quiz stays as the fallback (unsupported link, provider outage, not yet released, "I'd rather answer questions").

Provider chain behind one `CatalogProvider` interface: **Deezer first** (no key, ISRC on every track); Spotify client-credentials only to resolve Spotify links, behind a flag until the app's quota mode is confirmed (Spotify restricted development-mode apps in Feb–Mar 2026); MusicBrainz for ISRC → work/ISWC at 1 request/second.

| Slice | Build | Depends on |
|---|---|---|
| A1 | `shared/src/schemas/catalogScan.ts`, `shared/src/rights/catalogCoverage.ts` (four columns: SoundExchange, MLC, PRO, ISWC/work; cell = `verified` / `unverified` / `missing_data`; **no amount field**), `registryLookupLinks.ts` | — |
| A2 | `firebase/src/catalogScan/providers/{types,deezer,spotify,musicbrainz,chain}.ts`, `urlParser.ts` (IDs from an allowlist of hosts; the pasted URL is never fetched), `providerCache.ts` | A1 |
| A3 | `startCatalogScan`, `getCatalogScan`, `catalogScanWorker` (task queue), `scanBudget.ts`. App Check on; anonymous callers through fail-closed Arcjet + 5 scans/hour per IP; global daily provider budget. Server-only collections `catalog_scans/{id}/tracks`, `catalog_scan_index`, `catalog_provider_cache` with TTLs. Up to 500 tracks listed, real total shown; background enrichment capped at 100 for anonymous scans, the rest read "not checked yet". Private `scanId` (import rights) and public `shareId` | A2 |
| A4 | `landing/src/pages/CatalogScanPage.tsx`, `components/scan/{ScanInput,CoverageGrid,ScanSummary}.tsx`, `lib/catalogScanService.ts`; routes `/scan`, `/scan/r/:shareId`; `nowWhat.ts` hook `already-released` → `/scan` | A1 |
| A5 | `prospect_assessments` gains `kind:'catalog_scan'` + server-written summary (rules); `shareMeta.ts` scan route; `firebase.json` rewrite; scan branch in `sendPassportReportEmail.ts` (also confirm it does not log email addresses) | A1 |
| A6 | `importCatalogScan` callable: writes `users/{uid}/tracks/isrc_{ISRC}` as `ownershipStatus:'unconfirmed'`, merges on ISRC (pattern `ingestEarningsReport.ts:267-280`), title-only matches flagged not merged; `services/onboarding/catalogScanImportService.ts` | A3, A5 |
| A7 | `modules/registration/components/CatalogCoverageGrid.tsx` + service; "Coverage" tab in `RegistrationCenter.tsx`; cell opens `RightsRegistrationWalkthroughModal`. A client-written `submitted` shows as "filed, awaiting confirmation", not verified | A1 |
| A8 | Server-written `registrations/…/observations`; desktop copilot read-only lookups per society (reconnects unreachable `RightsCopilotModal.tsx` / `RightsCopilotService.ts`); SoundExchange and MLC providers behind a flag until access is granted | A7 |

### Track B — Every collaborator becomes a user

| Slice | Build | Depends on |
|---|---|---|
| B1 | `legal/agreements.ts`: `requestAgreementSignatures` takes `signerIds?` so resending to one person does not revoke everyone else's link (it does today). New `legal/signingEmail.ts` sends after the transaction commits; raw address never stored (hash + hint only). Owner panel: optional email per signer, "Resend to this person", copy-link stays as fallback | — |
| B2 | Token-only `previewAgreementForSigning` (App Check, per-IP limit, records first view). New public surface `modules/legal/signing/SigningSurface.tsx` branched in `core/App.tsx:304-324` beside the tax-form page, so a visitor never lands on the studio login. Inline sign-up / sign-in; signing still needs a verified account | B1 |
| B3 | `payees/payeeProjection.ts`: triggers write `payees/{uid}/agreements/*` and `payees/{uid}/payout_legs/*` holding only that payee's own lines, integer micros. Rules: that payee reads, nobody writes. Owner documents stay owner-only. `modules/finance/payee/PayeeEarningsPanel.tsx` + Stripe Connect call to action; replaces the `StripeConnectOnboarding.tsx` stub (its list is always empty) | — |
| B4 | Server-only `growthEvents`: link issued → viewed → signed → payouts enabled; scan started → claimed → imported | B1–B3, A3 |
| B5 | Team invites: `organization_invites` are written (`OrganizationService.ts:141`) and nobody can accept them. `acceptOrganizationInvite` + invitee screen, reusing B1/B2 | B2 |

### S0 — Monthly statement breakdown (prerequisite for C3c, D, E)

Today one earnings doc covers one song across a statement's whole span (`normalizedStatementMapper.ts:82-83` takes the first and last month), net revenue is a float, and service and territory are dropped. Add per-month `{streams, netMicros}` and integer totals in `ingestEarningsReport.ts`; re-uploading an old statement upgrades its docs without recording a second event.

### Track C — Connected Intelligence

`evaluateConnectedIntelligence` (`shared/schemas/connectedIntelligence.ts:150`) has no caller. It also cannot run on real data yet: it needs a canonical release entity per event and none are ever stored.

| Slice | Build |
|---|---|
| C1 | Stable `gapKey` (action identity without the event id) so one gap is one queue item; `schemas/connectedIntelligenceQueue.ts` with fixed priority tiers |
| C2 | `functions/music/catalogProjection.ts`: store release and recording entities and their links inside the caller's transaction |
| C3a | `pollDeliveryStatus.ts`, `processDDEXAck.ts`: transactional, record `delivery.status_changed`; `release.live` only from a distributor or DSP confirmation, never from a guess |
| C3b | `ingestCwrAck.ts`: `registration.confirmed` only when accepted and independently verified (parallel with C3a) |
| C3c | `usage.reported` per matched release from the earnings batch (after S0) |
| C4 | `functions/events/connectedIntelligenceReview.ts` + one registry line in `domainEventRelay.ts`. Writes `users/{uid}/connectedIntelligence/{gapKey}` (owner reads, server writes); resolved gaps close themselves. **The one relay consumer needing owner approval** |
| C5 | Resolver routes per action code: claims → Legal, registration → Registration, platform/territory → Distribution, rights → Legal. Four codes have no destination today (owner decision 2) |
| C6 | `modules/dashboard/components/NeedsYouQueue.tsx` mounted from `CustomDashboard.tsx` (`CustomDashboardWidgets.tsx` is at its cap) |

### Track D — Ads that stop when they stop paying

| Slice | Build |
|---|---|
| D1 | `shared/src/finance/perStreamRate.ts` (this song's last 12 months → catalog average → artist's own entry, each labelled with its source) and `adPayback.ts` (bound in integers) |
| D2 | `marketing/campaignPauseService.ts`: one pause path. Today there are two with different credentials, and the renderer wrapper `AdAutomationService.pauseCampaign` has no caller. Artist's own stored credentials only |
| D3 | `marketing/campaignPaybackMonitor.ts`, daily. Spend from adapter `fetchTelemetry`, redirects from `conversionEventOutbox` (inside its 7-day window). No ClickHouse. A failed fetch marks the day unavailable, never zero. Over the bound N days → proposal |
| D4 | `approveCampaignPause` callable, bound to the proposal's content hash (model: `finance/payouts/approvePayoutBatch.ts`) |
| D5 | `CampaignPaybackPanel.tsx`: figures labelled "Estimate" / "Assumption: you set this"; one-tap approve via `ConfirmDialog` |
| D6 | When real statements cover the campaign months, store the measured rate and offer it as the next default |

### Track E — What your catalog is worth

| Slice | Build |
|---|---|
| E2 | `shared/src/finance/catalogValuation.ts`: months on file, trailing-12-month net, trend, missing months. Under 12 months → "N of 12 months on file", no number. Range = that net × the artist's own multiple range |
| E3 | `getCatalogValuation`, `saveValuationAssumptions` callables (server-side: inputs include server-only data) |
| E4 | `finance/valuationGaps.ts`: revenue on unmatched ISRCs (real figure from S0), missing months, works with no accepted registration, open catalog-audit tasks, open Track C items. No uplift figure unless it is real |
| E5 | `CatalogValuePanel.tsx` replaces `RoyaltiesPrediction` in Finance. Copy: "You keep 100%. indii never buys catalogs or offers advances." |

## 5. What the design pass corrected

- The three unused judgments examined (`judgeNextBestAction`, `judgeContractRecoupmentPace`, `judgeStatementAnomalyTriage`) do not fit as written: canned fallbacks, float money, inputs the data does not keep. They are **not** wired in v1. The other 35 need the same look before any is connected.
- Ad figures are not what their names suggest: `committedCents` is budget, not spend; the Meta adapter's "DSP clicks" are ad-to-smart-link clicks.
- The rights copilot is desktop-only and has no read-only lookup today.

## 6. Connect what's built

### 6.0 First-sale blocker (Phase 0)

The in-app Founders Pass purchase is wired to the wrong server function.

- `modules/founders/FoundersCheckout.tsx:81` calls `createOneTimeCheckout` with product `founder_seat` and `metadata: { type: 'founder_seat' }`.
- `subscription/createOneTimeCheckout.ts:156-172` strips the client's `type` and stamps `type: 'one_time'` (a deliberate security rule). It also needs a `founder_seat` document in the `products` or `catalog_items` collection, or it rejects the request (`:108-116`).
- The Stripe webhook only runs founder fulfillment when `type === 'founder_seat'` (`stripe/webhookHandler.ts:513`).
- The function built for this, `createFoundingOwnerCheckout` (`subscription/foundingOwnerCheckout.ts`), stamps the right type, checks the paid amount, and requires a waitlist invitation. **Nothing calls it** — not the app, the landing site, or the admin dashboard.

Result, confirmed against production on 2026-12-03: neither `products/founder_seat` nor `catalog_items/founder_seat` exists in project `indii-music-founder`, so the request is refused and the buyer sees "Stripe checkout is temporarily unavailable". Had the document existed, the buyer would have paid and never been made a founder.

**Repair:** branch `claude/founders-checkout-wiring` (ISSUE-1424). See §10.

Fix: point `FoundersCheckout.tsx` at `createFoundingOwnerCheckout`; show the "invitation required" state it returns; then run the real test-mode purchase end to end (pay → webhook → fulfillment record → activation pending → founder status).

**The whole first sale, step by step, as built today:**

| Step | Where | State |
|---|---|---|
| 1. Artist joins the waitlist | landing → `joinFoundingArtistWaitlist` | wired |
| 2. Owner invites them | admin dashboard `WaitlistPanel` → `inviteNextFoundingArtist` → email to `indii.music/accept-invitation` | wired; no workflow deploys the admin dashboard — confirm how it is run |
| 3. Artist accepts | landing `/accept-invitation` → `acceptFoundingArtistInvitation` | wired |
| 4. Artist pays | `FoundersCheckout.tsx` | **wrong function (above)** |
| 5. Artist returns from Stripe to `/finance?payment=success&type=founder` | — | **nothing reads the return**; no confirmation screen (T12) |
| 6. Payment recorded | webhook → `fulfillFoundingOwnerCheckout` writes `founderPaymentStatus`, `founderPaidAt` on the user | **no screen in the app, landing or admin reads those fields** |
| 7. Owner activates the seat | admin `FoundersPortal` → `activateFounderPass` | wired (admin only) |

### 6.05 What a paying artist can finish today

Stated so the offer matches the product. Verified in code unless marked.

- **Can finish:** catalog and metadata, split sheets with in-app signing, registration preparation and society exports, release package building and validation, artwork and video, campaign planning, statement upload and royalty allocation, payout staging.
- **Stops short of the outside world:** delivery. All four registered adapters need SFTP credentials or an API key the artist must supply (`DistroKidAdapter.ts:82,150`, `CDBabyAdapter.ts:132`, `SymphonicAdapter.ts:130`, `TuneCoreAdapter.ts:177`); without them the result is "ready for manual submission". `skills/direct-distribution/SKILL.md` says the same: transport exists, no partner acceptance is implied. To confirm with you: which distributor or store, if any, has issued indii or its artists delivery credentials. The landing page already words this honestly ("delivery preparation").
- **Stops short:** payouts are staged, not sent (BOS plan §4.2).
- **Unverified this session:** whether the trained agent endpoints are deployed. `services/agent/fine-tuned-endpoints.generated.ts` was last synced 2026-06-21, and a note from 2026-06-20 says the endpoints were undeployed and agents fall back to the base model.

### 6.1 Truth and safety fixes (Phase 1)

| # | Today | Fix |
|---|---|---|
| T1 | Downgraded on closer reading. The contract analyzer uses the same client intelligence path as every agent feature, and temperature 1.0 is the server convention too. What is true: `legal/analyzeContract.ts` is deployed with no caller, so the analysis exists twice | owner decides: retire the callable or move the screen onto it (ISSUE-1770, low) |
| T2 | `finance/components/RoyaltiesPrediction.tsx` invents its chart: 280 streams/day per release, a 1.1%/day decay, a platform split, $0.004/stream (`:21`, `:46-54`). `MultiCurrencyLedger.tsx:19` hardcodes exchange rates | real data or an honest empty state (E5 replaces the first) |
| T3 | Mission and roadmap say 7 distributor adapters; `DistributorService.ts:55-58` registers 4. Believe, ONErpm, UnitedMasters exist, unregistered | verify and register, or correct the claim |
| T4 | 21 of 25 capabilities on agent cards (`services/agent/a2a/cards/`: `finance.royalty`, `finance.tax`, `finance.accounting`, `legal.contracts`, `legal.compliance`) have no code | back each with an existing service, or remove until built |
| T5 | `getSocialConnectionStatus` (`functions/social-connections.ts:26`) is never exported, so never deployed; `functions/index.ts` is a stale second index | export or retire |
| T6 | A release's `deliveryStatus` can be written from the client: it is not in `authorityFieldsUnchanged` (`firestore.rules:45`) | make delivery fields server-only (check `DistributionTools.ts:643` first) |
| T7 | Withdrawn. `processDDEXAck.ts:87` names its storage bucket, which the Error Ledger (2026-07-21) prescribes for server event triggers; CLAUDE.md §11 covers frontend source only | none (ISSUE-1775, closed as not a defect) |
| T8 | Marketplace cart checkout (`modules/marketplace/index.tsx:26` → `services/marketplace/MarketplaceCheckoutService.ts:18`) calls the **subscription** function `createCheckoutSession` with a cart payload. The real one is `createMarketplaceCheckout`. Marketplace is off by default, so no artist hits this yet | call the right function before the flag is turned on |
| T9 | `marketing/components/AdBuyingPanel.tsx:156-162`: "Connect Meta/TikTok Account (Coming Soon)" is permanently disabled, while the server-side Meta connection with ad scopes exists | wire the button to the existing connection flow (Track D depends on it) |
| T10 | `marketing/components/MomentumTracker.tsx:77`: ad spend is always shown as 0 ("mocked for now") though committed spend is recorded in the ledger | read real spend or hide the series |
| T12 | No screen reads a payment return. Subscription, founder seat, credit pack and marketplace all send the buyer back with `?payment=success`, `?session_id=`, `?checkout=success` or `?purchase=success`, and nothing reads any of them | one return handler in Finance: confirm, refresh the plan, show the receipt |
| T13 | Stripe Connect sends payees back to `app.indii.music/finance/stripe/success` and `/refresh` (`stripe/connect.ts:98-99`); the app has no handling for either | handle both in the payee panel (Track B3) |
| T14 | "Find Counsel" links to `indii.music/legal/counsel-booking` (`modules/legal/LegalDashboard.tsx:652`); the landing site has no such page | build the page or remove the link |
| T15 | Seven queries filter on one field and sort on another with no matching index in `packages/firebase/firestore.indexes.json`: `campaigns` (userId + startDate, `MarketingService.ts:140`), `creative_sessions` (userId + updatedAt, `CreativeSessionService.ts:92`), `scheduledPosts` (userId + status + scheduledAt, `useSocial.ts:97`), `label_deals` (`FinanceFirestoreService.ts:77`), `audit_logs` (`SecurityTools.ts:223`), `career_memory_archive` (`ReleaseHarnessAdapters.ts:256`), `conversionEventOutbox` (status + updatedAt, `databaseMaintenance.ts:565`). Live would fail with "requires an index" unless one was created by hand in the console (not checked) | add the indexes to the file |
| T16 | Three different team sizes: mission says 21 specialists, landing says "23-piece team" (`LegacyComparison.tsx:200`), `agentConfig.ts` registers 25 | pick the true number and use it everywhere |
| T17 | `landing/src/components/FounderRoyaltyCalculator.tsx` (402 lines, fee comparison with source checks, updated 2026-11-26) is mounted nowhere | mount it on the landing page or the founders flow |
| T11 | Results that are fetched by nothing: email campaign stats, SMS delivery status, social post insights, invoices (`EmailMarketingService.getCampaignStats`, `SMSMarketingService.getSMSStatus`, `SocialAutoPosterService.getPostInsights`, `PaymentService.getLatestInvoice`) | show them where the action was taken, or retire the wrappers |

### 6.2 Built, not connected (connect-or-retire per group)

| Group | Unreachable pieces | Natural home |
|---|---|---|
| Release QC chain | `DDEXPreFlightService` (so `judgeDDEXPreFlight` never runs), `AudioQCService`, `SubmissionTriageService`, `BatchDeliveryService`, three package builders | release wizard → distribution-ready gate |
| Rights and provenance engines (shared; tests only) | `rights/aiTrainingConsent`, `rights/dspProvenancePolicy`, `rights/recordingWorkMatching`, `distribution/ernCompatibility`, `rdrRccTsv`, `ecmContracts`, `ddexStandardsRegistry`, `schemas/musicActionExecution`, `security/auditLog`, `security/agentControlIntegrity` | release disclosures, DDEX generation, agent monitoring; recheck each closed ledger issue that cites them |
| Video session editing | callables `generateSessionEditPlan`, `approveSessionEditPlan`, `alignSessionMaster`, `retrySessionProxyJob` have no client; `ReviewStep`, `ZoomableTimeline`, `NLEMediaProbeService` | after upload in `SessionIngestionPanel.tsx` |
| Money safety | `FraudDetectionService`, `ReceiptOCRService`, `MultiCurrencyService`, `PredictiveRoyaltyService`, `EarningsBreakdown` + `useEarnings` | earnings ingest, capture, finance |
| Agent memory | `AutoMemoryExtractor` and `AgentOptimizer` (roadmap Phase 4 lists both as not built), `MemorySearch`, `MemoryInboxWatcher`, `EvolutionEngine`, `AgentLoopService` (646 lines), `NegotiationOrchestrator` | agent runtime; decide per file |
| Touring | `RiderService`, `RiderChecklist`, `useRider`, `useTourGeo` | touring (ISSUE-697..704) |
| Merch | `MerchCanvas`, `ProMerch`, `StandardMerch`, `ShowroomStage`, `ScenarioBuilder` | merchandise |
| Distribution views | `TerritoryRightsPanel`, `ReleaseStatusList`, `MultiDistributorProgress`, `YouTubeDataService` | distribution, publishing |
| Security | `useSessionTimeout` (confirm `SessionTimeoutOverlay` is mounted), `CopyrightFilterService` | app shell, master upload |
| Likely replaced — ask before retiring | `PandaDocService`, `DigitalSignatureService`, `DAWIntegrationService` (847 lines; outside the scope boundary), stem-separation judgments | owner decides |
| Leave alone | web3 files (deferred on purpose) | — |

### 6.3 Built and switched off by default

Defaults in `renderer/src/config/featureFlags.ts:72-108`. Remote Config can override them in production; live values were not checked.

| Flag (default off) | What sits behind it |
|---|---|
| `MARKETPLACE` | marketplace module (and bug T8) |
| `SOCIAL_POSTING` | scheduled post delivery, Bluesky posting |
| `CANONICAL_MUSIC_ENTITIES` | the canonical catalog that Track C needs |
| `DDEX_ECM` | `shared/distribution/ecmContracts` (unused today) |
| `DESKTOP_AUTO_UPDATE` | the desktop update path shipped in 2.0.0 |
| `AVATAR_GENERATION`, `RAW_CONVERTER`, `WEB3` | experimental or deferred |

Each needs a decision: turn on after a real-path check, or keep off and say so in the roadmap.

### 6.4 Checked and found sound

Client-to-server function names, agent tool grants, security-rule coverage for every collection the client touches, background job registration, and the desktop bridge (apart from `probe-media` and three `computer:*` calls). Mock data in the app is confined to the end-to-end test switch. Skipped tests: 48 unit, 64 end-to-end — worth a pass, not urgent.

## 7. Keep it connected (Phase 0)

`scripts/check-connectedness.mjs` + `npm run check:connected`, modelled on the file-size ratchet: fails when a new source file is unreachable from an entry point, a new server export has no caller or trigger, a new event type has no producer, or a new `judge*` has no caller. Today's findings go in an allowlist that may only shrink. Added to `/plat`.

## 8. Verification

- Per slice: unit tests; Firestore rules emulator for every new collection (`payees`, `connectedIntelligence`, `catalog_*`, `growthEvents`, pause proposals); local-real emulator with the Admin SDK for transactional writes; mutation check on each event emitter.
- Provider behaviour: opt-in live contract test against the real APIs, not faked responses.
- Real path, per `.agent/REAL_USER_AUTHENTICITY.md`:
  - A — anonymous scan of a real artist link on the deployed site, claimed by a new genuine account, tracks appear in Registration.
  - B — a real second person receives the email, signs up, verifies, signs, and sees their owed line. A human does email verification and Stripe identity steps.
  - C — claims can be proven now; delivery and registration items stay **blocked** until a real distributor or society acknowledgement exists.
  - D — needs a live Meta campaign and affects real spend: **blocked until the owner authorizes it**.
  - E — value shown from genuinely uploaded statements.
- `/plat` before every push; CI run URL in each ledger entry marked fixed. No slice is called done on unit tests alone.

## 9. Owner decisions

1. Approve the relay consumer `connected-intelligence-review`.
2. C5: four action codes have no destination. Allow provenance to be upgraded in place (relaxes the create-only catalog store), or keep those items out of the queue?
3. T6: make delivery fields server-only.
4. A: is the Spotify app on extended quota? Apply for SoundExchange and MLC lookup access? Deezer and MusicBrainz commercial-use terms need your read.
5. A6: anyone can import any public catalog (tracks stay `unconfirmed`, but imported ISRCs will match statements). Acceptable?
6. B2: allow reading the sheet with the link alone before sign-up? (Today any verified account holding the link can read it.)
7. B1: require the signing account's email to match the invited one, or only record whether it matched?
8. T3: connect three adapters, or correct the claim to four?
9. D: defaults for N days and minimum spend — visible defaults or required entry? Phone push on a proposal?
10. E: artist must enter the multiple, or show a labelled starting range?
11. §6.2: connect or retire, group by group.
15. §6.05: which distributor or store has issued delivery credentials, if any? This decides what "distribution" can promise the first founders.
16. §6.05: are the trained agent endpoints deployed today?
17. §6.0 step 2: how is the admin dashboard run, and can you open it now?
13. §6.0: the correct founder checkout requires a waitlist invitation first. Keep that gate for the first ten founders?
14. §6.3: which switched-off features go on, and in what order?
12. Does the Stripe Connect return page `app.indii.music/finance/stripe/success` exist? Is `VITE_FIREBASE_APP_CHECK_KEY` set in the landing build (scans fail without it)?

## 10. Current State

- **2026-12-03 (audit):** four read-only passes produced §2 and §6. Nothing was changed in the product. Two design passes produced §4 and §5.
- **2026-12-03 (repair 1, ISSUE-1424):** branch `claude/founders-checkout-wiring`. The Founders screen now calls `createFoundingOwnerCheckout` through `packages/renderer/src/services/founders/FoundingOwnerCheckoutService.ts`, sends the recognition line, shows the server's eligibility reason, and stops on a price mismatch. Evidence: 18 unit tests, a mutation check on the callable name, typecheck and lint. This is structural proof only. Remaining: deploy, then one genuine invited account completes a Stripe test-mode purchase end to end.
- **2026-12-03 (already built elsewhere):** the break-even model that Track D slice D1 needs landed separately as ISSUE-1767 (`packages/shared/src/finance/releaseBudget.ts`, pull request 1106). Track D should reuse it instead of adding `perStreamRate.ts` afresh; check what it already exports first.
- **2026-12-04 (repair 2, ISSUE-1828, partial):** same branch. `PaymentReturnNotice` tells a buyer what happened on return from Stripe, from the server record only. Built for the founder seat and subscriptions; credit pack and marketplace say they cannot be confirmed yet. Evidence: 29 unit tests and a signed-out browser check of the cancelled and confirming states. Remaining: credit pack and marketplace confirmation, deploy, a genuine test-mode purchase.
- **2026-12-04 (withdrawn):** ISSUE-1775 (bucket named in the DDEX acknowledgement trigger) is documented practice, not a defect.
- **2026-12-04 (merge with main):** the payment-confirmation issue was renumbered from ISSUE-1768 to ISSUE-1828, because the P5 collaborator funnel landed on `main` as ISSUE-1768 (pull request 1114). That work (collaborator view, `CollaborationsPage`, signing page and Stripe Connect changes) overlaps Track B and ISSUE-1818: recheck both against it before starting any Track B slice.
- **2026-12-04 (repair 3, ISSUE-1777, partial):** branch `claude/firestore-indexes-1777`, stacked on the first. Seven composite indexes declared, with a coverage test. Remaining: deploy and confirm each screen loads.
- **2026-12-04 (corrected):** ISSUE-1770 downgraded to low; ISSUE-1769 needs a multi-item server checkout, not a rewire (the server sells one product per session).
- **2026-12-04 (repair 4, ISSUE-1771, partial):** branch `claude/finance-real-numbers-1771`, stacked on the indexes branch. The Royalties tab now reads uploaded statements, the Currency tab says it is not connected, and the momentum chart drops the always-zero ad spend and the figure derived from it. Remaining: deploy and a signed-in look at each tab.
- **2026-12-04 (repair 5, ISSUE-1774, partial):** branch `claude/release-delivery-server-only-1774`, stacked on the finance branch. Delivery fields on a release are server-only in the rules; 410 emulator rule tests pass and a mutation check fails as it should. Remaining: deploy the rules.
- **2026-12-07 (on main):** credit pack confirmation and the wallet fix (ISSUE-1838, pull request 1138); monthly statement series S0 (ISSUE-1822, pull request 1141).
- **2026-12-07 (repair 6, ISSUE-1778, partial):** branch `claude/dead-ends-t13-t14`. T13: Stripe Connect returns an artist to Finance → Payout account, which is now a real payout card instead of a stub. T14: the Counsel tab says no attorneys are listed; the unnamed partner card and its dead booking link are gone. Found on the way: ISSUE-1839 (the agent's Connect tool cannot do what it says). Remaining: deploy, and one real run of payout setup from Finance.
- **2026-12-07 (repair 7, ISSUE-1824, partial):** branch `claude/latest-invoice-1824`. T11, first of four: a paid plan now shows its latest invoice in Finance → Subscription, read from Stripe by the existing `generateInvoice` function. Email, text and post results still have no screen.
- **2026-12-07 (on main and deployed):** pull requests 1139 (connectedness check), 1142 (ISSUE-1778), 1143 (ISSUE-1824 invoice).
- **2026-12-07 (repair 8, ISSUE-1825):** branch `claude/landing-calculator-1825`. T17: calculator mounted with prices rechecked against the live provider pages (two links were dead, one plan name was wrong). T16: the landing page states no team size; mission.md states the registry's 25.
- **2026-12-07 (repair 9, ISSUE-1828):** branch `claude/marketplace-return-1828`. A single-item marketplace purchase is confirmed on return from the buyer's own purchase record, found by the Stripe session id Stripe writes into the return address. Every checkout except the cart now confirms from the server record; the cart waits on ISSUE-1769. Remaining: one genuine test-mode purchase per checkout.
- **2026-12-07 (repair 10, ISSUE-1769, T8):** branch `claude/marketplace-cart-checkout-1769`. The cart has a server checkout of its own: every line priced and reserved in one transaction, one Stripe session, and the webhook records, releases or refunds the whole cart. The product card can now add to the cart, which nothing could before. Remaining: deploy and one real two-seller test-mode purchase.
- **2026-12-07 (repair 11, ISSUE-1776 connect half, T9):** branch `claude/meta-ad-connect-1776`. Marketing → Ad Buying connects a Meta ad account through the existing Meta connection with ad permissions, shows the ad account the server stored, and brings the artist back to Ad Buying. The inert targeting form, the local pause toggle and the TikTok toggle are gone; the panel points to the real launch path in Creative Studio, which now says "connect an ad account first, nothing was created" when that is the reason. Remaining: deploy; Meta app review for `ads_management` and `ads_read`; one genuine account connects. The pause path stays with Track D (D2, D4).
- **2026-12-07 (repair 12, ISSUE-1826):** branch `claude/retire-undeployed-callable-1826` (ISSUE-1773 itself had already landed in pull request 1155). The undeployed `getSocialConnectionStatus` is retired: unused, and it equated a stats cache with a live connection. `check:connected` now fails on any Cloud Functions trigger the deployed entry never imports. Pull request 1157. Then, on the owner's yes, branch `claude/delete-unreachable-functions-1826` deletes the stale `functions/index.ts` and the 13 other unreachable server files; no server file is unreachable now.
- **2026-12-07 (repair 13, ISSUE-1772):** branch `claude/register-distributors-1772`, on the owner's yes. Believe, ONErpm and UnitedMasters are rebuilt on what they actually offer (DDEX by SFTP for partner accounts, otherwise a checked release the artist uploads in the distributor's app) and registered, so all seven distributors the release forms offer now load. First-time SFTP connections now work: credentials are stored before the desktop login reads them. Remaining: merge; one real partner SFTP delivery.
- **2026-12-07 (repair 14, ISSUE-1772 honesty pass):** branch `claude/distributor-honesty-1772`, on the owner's ask. Repair 13 merged as pull request 1159. DistroKid, TuneCore and CD Baby now check a release and hand it to the artist to upload (none offers indii a delivery connection); Symphonic delivers by SFTP only for access it issued. Invented hosts, the invented TuneCore API, made-up statuses and zero earnings are gone from the adapters, the server status poller and the CSPs. SFTP packages now carry the audio and cover, or are refused with the reason. ISSUE-1826 is closed. Remaining: merge; desktop download of cloud audio into the package and multi-track release messages before partner SFTP is general.
- **2026-12-07 (repair 15, ISSUE-1772 cloud masters):** branch `claude/partner-package-masters-1772`. Repair 14 merged as pull request 1160. Partner SFTP packages now carry the master and cover the release wizard stored online: the desktop app downloads them through the same checks as direct distribution (size, SHA-256, measured audio format, cover size) and saves them under the names the release message uses. Package folders now use the id the desktop packager accepts; before, staging would have failed in the desktop app. Remaining: merge; one real partner SFTP delivery; multi-track release messages.
- **2026-12-07 (repair 16, ISSUE-1772 wizard sends):** merged as pull request 1162, `4435ddf26f` (deploy run 47980663375 green). Repair 15 merged as pull request 1161. No screen called the distributor adapters' send step, so a release made in the wizard never reached any distributor while the wizard said it was submitted. After packaging, the wizard now sends to each chosen distributor (SFTP where the distributor issued access, otherwise a checked release the artist uploads), saves each outcome on the release, and shows it. Remaining: one genuine release through a connected partner account; multi-track messages once a screen makes multi-track releases.
- **2026-12-11 (ISSUE-1815, branch `claude/release-preflight-1815`):** the release wizard's review step runs the DSP pre-flight and blocks a malformed ISRC or UPC; its featured-artist rule now matches "feat." and "ft.". T2 was already done (`RoyaltiesPrediction.tsx` is gone). T11's email, text and post results cannot exist until sending is built (ISSUE-1474, ISSUE-1476); see ISSUE-1824.
- **2026-12-11 (ISSUE-1818, plan B1 first half, branch `claude/resend-one-signer-1818`):** `requestAgreementSignatures` takes `signerIds`; the owner panel reissues one person's link without revoking the others. B1's email half is not started (needs a mail provider).
- **Next, in order:** §6.1 truth and safety fixes → Track A ∥ Track B → S0 → Track C → Track D ∥ Track E.
- **Blocked on the owner:** the decisions in §9. The ones that gate the first sale are how the admin dashboard is run and whether the invitation requirement stays for the first ten founders.
