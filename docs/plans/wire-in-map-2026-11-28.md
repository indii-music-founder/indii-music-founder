# Wire-in map — 2026-11-28

Tracking: ISSUE-1727 in `.agent/test_ledger/OPEN_ISSUES_V4.md`. Source list: the 109 never-imported renderer files from the dead-code scan.

**How to read this:** "Jev's call" is TypeSafe Jev's classification from each file's source, whether its own imports are live, and live files with similar names. Below 0.65 confidence it is a hint, not a finding; Jev was wrong on several files I checked by hand (marked ✔). Wire a file only after confirming its data source is live and a host screen or caller exists. Otherwise it becomes a dead or misleading control.

Jev: 10 calls, 147,861 input / 6,381 output tokens.

## Ready to wire (43)

| Conf. | Lines | File (under `packages/renderer/src/`) | Status |
| ---: | ---: | --- | --- |
| 0.94 | 166 | `modules/dashboard/components/RecentProjects.tsx` | ✅ wired (W1–W2) |
| 0.92 | 49 | `core/components/ui/ThemeToggle.tsx` | ✔ verified: blocked — no light-theme CSS |
| 0.92 | 42 | `modules/debug/useErrorReporting.ts` | ✅ wired (W3) |
| 0.92 | 114 | `services/marketing/CommunityWebhookService.ts` | ✔ verified: needs backend — CSP blocks webhook hosts |
| 0.90 | 101 | `core/components/SidecarStatus.tsx` | ✔ verified: blocked — nothing reports sidecar health |
| 0.86 | 69 | `modules/dashboard/components/ChatMessages.tsx` | ✔ verified: superseded — live chat components |
| 0.85 | 113 | `components/layout/ModuleDashboard.tsx` | ✔ verified: superseded — AdaptiveWorkspace |
| 0.85 | 101 | `components/shared/SessionTimeoutOverlay.tsx` | ✔ verified: blocked — click-to-dismiss, needs re-auth design |
| 0.85 | 75 | `modules/merchandise/hooks/usePerformanceMonitor.ts` |  |
| 0.79 | 152 | `modules/dashboard/components/OrganizationSelector.tsx` | ✔ verified: product call — org switching is dev-gated |
| 0.76 | 69 | `core/components/ApiKeyErrorModal.tsx` | ✔ verified: obsolete — client API keys removed |
| 0.74 | 192 | `modules/observability/components/CircuitBreakerPanel.tsx` | ✅ wired (W1–W2) |
| 0.71 | 152 | `components/shared/DoNotSellToggle.tsx` | ✅ wired (W4) — Settings → Privacy, enforced on consent + Sentry |
| 0.69 | 142 | `modules/creative/components/veo/VeoSettingsPanel.tsx` | ✔ verified: superseded — DirectGenerationTab |
| 0.68 | 92 | `modules/settings/components/DownloadHub.tsx` | ✅ wired (W1–W2) |
| 0.64 | 60 | `modules/publishing/hooks/useDistributorConnections.ts` | ✔ verified: superseded — distribution (ISSUE-1441) |
| 0.62 | 222 | `modules/creative/components/ImageSubMenu.tsx` |  |
| 0.61 | 199 | `modules/social/components/UserProfileHeader.tsx` | ✅ wired (W3) |
| 0.59 | 31 | `hooks/useLanguage.ts` | ✅ wired (W1–W2) |
| 0.57 | 81 | `modules/merchandise/components/RecentDesignItem.tsx` |  |
| 0.47 | 376 | `modules/marketing/components/IntelligenceEnhancePostModal.tsx` | ✅ wired (W3) |
| 0.46 | 97 | `services/legal/ContractSnippetStore.ts` |  |
| 0.41 | 228 | `components/agent/ReflectionPanel.tsx` |  |
| 0.41 | 21 | `modules/core/components/CinematicTransition.tsx` |  |
| 0.41 | 102 | `modules/dashboard/components/DataStorageManager.tsx` | ✅ wired (W1–W2) |
| 0.41 | 74 | `services/creative/EPKGeneratorService.ts` |  |
| 0.39 | 99 | `modules/dashboard/components/StatsRibbon.tsx` | ✅ wired (W1–W2) |
| 0.37 | 182 | `modules/publishing/components/MultiDistributorProgress.tsx` |  |
| 0.35 | 110 | `modules/merchandise/components/ScenarioBuilder.tsx` |  |
| 0.34 | 43 | `services/intelligence/OCRService.ts` |  |
| 0.31 | 36 | `modules/publishing/hooks/useEarnings.ts` | ✔ verified: superseded — finance (ISSUE-1441) |
| 0.31 | 194 | `service-worker.ts` |  |
| 0.30 | 54 | `modules/marketing/hooks/useTrackIngestion.ts` |  |
| 0.30 | 121 | `services/agent/orchestration/NegotiationOrchestrator.ts` |  |
| 0.29 | 71 | `modules/dashboard/components/KnowledgeBaseList.tsx` | ✅ wired (W1–W2) |
| 0.25 | 187 | `services/security/PrivateVaultService.ts` |  |
| 0.25 | 66 | `services/video/VideoRenderOrchestrator.ts` |  |
| 0.24 | 83 | `modules/creative/video/components/BriefingStep.tsx` |  |
| 0.24 | 27 | `services/audio/AudioVisualDirectionService.ts` |  |
| 0.24 | 91 | `services/image/IntelligenceImagePromptService.ts` |  |
| 0.24 | 90 | `services/knowledge/SamplePlatforms.ts` |  |
| 0.21 | 94 | `services/agent/orchestration/MastraService.ts` |  |
| 0.12 | 33 | `modules/core/components/RateLimitBackpressure.tsx` |  |

## Needs backend/consumer first (47)

| Conf. | Lines | File (under `packages/renderer/src/`) | Status |
| ---: | ---: | --- | --- |
| 0.99 | 115 | `services/legal/DigitalSignatureService.ts` |  |
| 0.98 | 63 | `services/audio/CopyrightFilterService.ts` |  |
| 0.91 | 74 | `services/marketing/PrintDispatchService.ts` |  |
| 0.90 | 264 | `services/distribution/YouTubeDataService.ts` |  |
| 0.89 | 97 | `hooks/useSonicBridge.ts` |  |
| 0.89 | 89 | `services/legal/NotarizeService.ts` |  |
| 0.87 | 147 | `modules/onboarding/components/WhiteGloveIngestionHub.tsx` | ✅ wired (W5) — Files → Guided Import with results |
| 0.85 | 104 | `services/social/SocialPostingService.ts` |  |
| 0.82 | 128 | `services/distribution/proprietary-ingestion/EarningsProcessor.ts` |  |
| 0.80 | 316 | `modules/observability/components/SchedulerStatusPanel.tsx` | ✅ wired (W1–W2) |
| 0.80 | 147 | `services/distribution/proprietary-ingestion/IngestionIdentity.ts` |  |
| 0.79 | 103 | `services/distribution/BatchDeliveryService.ts` |  |
| 0.79 | 61 | `services/finance/MultiCurrencyService.ts` |  |
| 0.77 | 133 | `services/legal/PandaDocService.ts` |  |
| 0.75 | 194 | `components/agent/StreamingAgentCard.tsx` |  |
| 0.75 | 116 | `services/publishing/LODService.ts` |  |
| 0.73 | 81 | `services/agent/AgentAPIClient.ts` |  |
| 0.69 | 131 | `services/collaboration/CollaborationService.ts` |  |
| 0.69 | 43 | `services/distribution/SubmissionTriageService.ts` |  |
| 0.68 | 108 | `services/distribution/distrokid/DistroKidPackageBuilder.ts` |  |
| 0.66 | 282 | `services/agent/AgentContextBridge.ts` |  |
| 0.66 | 184 | `types/UserMemory.ts` |  |
| 0.64 | 107 | `services/distribution/cdbaby/CDBabyPackageBuilder.ts` |  |
| 0.57 | 251 | `services/security/CEOSyncService.ts` |  |
| 0.56 | 43 | `components/shared/LanguageSelector.tsx` | ✅ wired (W1–W2) |
| 0.55 | 132 | `modules/merchandise/components/ShowroomStage.tsx` |  |
| 0.55 | 84 | `services/audio/ClientPitchTracker.ts` |  |
| 0.55 | 105 | `services/distribution/VinylPressingService.ts` |  |
| 0.52 | 101 | `modules/agent/components/SecurityDashboard.tsx` |  |
| 0.52 | 50 | `services/catalog/SemanticCatalogFilterService.ts` |  |
| 0.51 | 61 | `modules/merchandise/components/PerformanceOverlay.tsx` |  |
| 0.47 | 117 | `services/legal/LegalAuditService.ts` |  |
| 0.42 | 38 | `modules/touring/hooks/useTourGeo.ts` |  |
| 0.42 | 215 | `services/agent/SessionTools.ts` |  |
| 0.40 | 191 | `services/agent/IndiiNucleus.ts` |  |
| 0.37 | 233 | `services/distribution/proprietary-ingestion/validation/ingestionSchema.ts` |  |
| 0.35 | 247 | `services/video/VeoTimelineIngestBridge.ts` |  |
| 0.32 | 61 | `modules/marketing/tools.ts` |  |
| 0.32 | 237 | `services/agent/memory/MemoryInboxWatcher.ts` |  |
| 0.32 | 242 | `services/intelligence/M5LocalFirstService.ts` |  |
| 0.31 | 131 | `services/analytics/EventBusService.ts` |  |
| 0.27 | 51 | `hooks/usePowerMonitor.ts` |  |
| 0.26 | 484 | `services/agent/memory/MemorySearch.ts` |  |
| 0.26 | 70 | `services/agent/memory/WikiLinter.ts` |  |
| 0.26 | 60 | `services/distribution/types/persistence.ts` |  |
| 0.25 | 71 | `services/legal/LegalArchiverService.ts` |  |
| 0.24 | 102 | `services/distribution/symphonic/SymphonicPackageBuilder.ts` |  |

## Live twin exists (3)

| Conf. | Lines | File (under `packages/renderer/src/`) | Status |
| ---: | ---: | --- | --- |
| 0.21 | 128 | `modules/distribution/components/ReleaseStatusList.tsx` | ✔ verified: superseded — ReleaseStatusCard |
| 0.15 | 210 | `core/theme/departmentRegistry.ts` |  |
| 0.06 | 58 | `services/intelligence/graph/types.ts` |  |

## Decorative/stub (8)

| Conf. | Lines | File (under `packages/renderer/src/`) | Status |
| ---: | ---: | --- | --- |
| 0.95 | 32 | `modules/desktop/components/DesktopWidget.tsx` |  |
| 0.92 | 54 | `modules/core/components/GodModeCanvas.tsx` |  |
| 0.86 | 63 | `modules/core/components/GenerativeUIMorpher.tsx` |  |
| 0.59 | 93 | `services/intelligence/graph/AgentGraphService.ts` |  |
| 0.56 | 33 | `modules/publicist/components/StatsTicker.tsx` |  |
| 0.42 | 169 | `modules/touring/services/TourGeoService.ts` | Connected for straight-line mileage between saved itinerary stops with coordinates. Audience data and live routing remain open. |
| 0.42 | 194 | `services/audio/export/DAWExportService.ts` |  |
| 0.36 | 168 | `services/agent/WorkflowCoordinator.ts` |  |

## Unclear (8)

| Conf. | Lines | File (under `packages/renderer/src/`) | Status |
| ---: | ---: | --- | --- |
| 0.62 | 188 | `hooks/useGestures.ts` |  |
| 0.50 | 49 | `modules/creative/video/components/IdeaStep.tsx` |  |
| 0.36 | 60 | `hooks/useE2EEncryption.ts` |  |
| 0.36 | 218 | `modules/merchandise/components/MerchCanvas.tsx` |  |
| 0.36 | 113 | `modules/publishing/components/EarningsBreakdown.tsx` | ✔ verified: superseded — finance EarningsDashboard (ISSUE-1441) |
| 0.35 | 50 | `hooks/useNetworkQuality.ts` |  |
| 0.30 | 268 | `modules/distribution/components/TerritoryRightsPanel.tsx` | ✔ verified: blocked — DDEX builder ignores territory splits |
| 0.21 | 238 | `services/design/templates.ts` |  |
## Restored helpers from the deleted prune branch (20)

These were removed on `claude/prune-unreachable-renderer` (deleted 2026-11-28 unmerged; the files are still on `main`). They stay on `main` and are triaged here so the map covers everything.

| Lines | File (under `packages/renderer/src/`) | Status |
| ---: | --- | --- |
| 102 | `utils/test-harness.ts` | ✔ verified: do not wire. It is a store backdoor that skips the agent to force views; dev-only. Removed (ISSUE-1794). |
| — | `services/distribution/proprietary-ingestion/DDEXStressTest.ts` | ✔ verified: stub that only returns `SKIPPED` Removed (ISSUE-1794). |
| — | `modules/distribution/verify-ui.ts` | ✔ verified: dry-run dev script, not app code Removed (ISSUE-1794). |
| — | `services/security/verify-credentials.ts` | ✔ verified: dev script with fake credentials, not app code Removed (ISSUE-1794). |
| — | `lib/promptSanitizer.ts` | Possible twin of `services/intelligence/utils/InputSanitizer`; compare before wiring Removed (ISSUE-1794). |
| — | `services/intelligence/observability/TraceService.ts` | Twin of live `services/agent/observability/TraceService.ts` Removed (ISSUE-1794). |
| — | `components/shared/GlobalKeyboardShortcuts2.tsx` | Twin of live `components/shared/GlobalKeyboardShortcuts.tsx` Removed (ISSUE-1794). |
| — | `hooks/useReducedMotion.ts`, `hooks/useVirtualList.ts`, `hooks/useLazyLoad.tsx`, `hooks/useKeyboardNav.ts`, `hooks/useSessionTimeout.ts` | Generic hooks; wire where a screen needs them |
| — | `lib/formatters.ts`, `utils/geocode.ts`, `utils/classNameUtils.ts`, `core/config/branding.ts` | Generic helpers; wire where a screen needs them |
| — | `services/analytics/analytics-queries.ts`, `services/agent/tools/shared/ToolValidator.ts`, `services/agent/specialists/debug-tools.ts`, `modules/registration/adapters/automationResult.ts` | Unverified; check for a live caller before wiring |


## Continuation audit — 2026-11-30

All 129 original candidates are accounted for below. This is a source audit, not a claim that the entire feature backlog is implemented or production-tested. Five dormant primitives now have real consumers. Other candidates remain explicitly pending, reusable, development-only, or alternatives. No stubs were mounted just to make an import graph green.

already connected: 15 | needs implementation: 60 | alternative retained: 32 | connected: 5 | development only: 5 | reusable helper: 12


**2026-12-06 (ISSUE-1794):** 38 candidates below were deleted at the owner's request: 32 marked "alternative retained", 5 "development only", and `WikiLinter`, marked "already connected" but reached only through `WikiCompiler`, which nothing imports (also deleted). Candidates marked "needs implementation" and "reusable helper" stay for wiring. Git history keeps the removed files.

| Candidate | State | Evidence / remaining contract |
| --- | --- | --- |
| `modules/dashboard/components/RecentProjects.tsx` | already connected | Production import: `modules/dashboard/components/CustomDashboardWidgets.tsx` |
| `core/components/ui/ThemeToggle.tsx` | needs implementation | No light-theme token system; setting alone has no effect. |
| `modules/debug/useErrorReporting.ts` | already connected | Production import: `core/App.tsx`, `modules/debug/useBugReport.ts`, `modules/debug/index.ts` |
| `services/marketing/CommunityWebhookService.ts` | needs implementation | Needs authenticated backend dispatch and platform configuration; browser CSP blocks hosts and errors are swallowed. |
| `core/components/SidecarStatus.tsx` | needs implementation | No production writer supplies sidecar health; cannot claim healthy. |
| `modules/dashboard/components/ChatMessages.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `components/layout/ModuleDashboard.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `components/shared/SessionTimeoutOverlay.tsx` | needs implementation | Click-to-dismiss curtain is not reauthentication. |
| `modules/merchandise/hooks/usePerformanceMonitor.ts` | needs implementation | Only dormant PerformanceOverlay imports it; dev-only diagnostics measure RAF cadence, not canvas rendering FPS. |
| `modules/dashboard/components/OrganizationSelector.tsx` | needs implementation | Organization switching remains intentionally dev-gated. |
| `core/components/ApiKeyErrorModal.tsx` | needs implementation | Client API-key entry was removed; backend admission owns credentials. |
| `modules/observability/components/CircuitBreakerPanel.tsx` | already connected | Production import: `modules/observability/ObservabilityDashboard.tsx` |
| `components/shared/DoNotSellToggle.tsx` | already connected | Production import: `modules/settings/settings-panel/PrivacySection.tsx` |
| `modules/creative/components/veo/VeoSettingsPanel.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `modules/settings/components/DownloadHub.tsx` | already connected | Production import: `modules/settings/settings-panel/DesktopSection.tsx` |
| `modules/publishing/hooks/useDistributorConnections.ts` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `modules/creative/components/ImageSubMenu.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `modules/social/components/UserProfileHeader.tsx` | already connected | Production import: `modules/social/components/SocialFeed.tsx` |
| `hooks/useLanguage.ts` | already connected | Production import: `components/shared/LanguageSelector.tsx` |
| `modules/merchandise/components/RecentDesignItem.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `modules/marketing/components/IntelligenceEnhancePostModal.tsx` | already connected | Production import: `modules/marketing/components/EditableCopyModal.tsx` |
| `services/legal/ContractSnippetStore.ts` | needs implementation | Root contract_snippets has no rules contract; seed clauses grant perpetual blanket rights. Requires reviewed owner-scoped library. |
| `components/agent/ReflectionPanel.tsx` | needs implementation | Starts paid refinement without cancellation/account fencing; existing reflection service is consumed by agent execution. |
| `modules/core/components/CinematicTransition.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `modules/dashboard/components/DataStorageManager.tsx` | already connected | Production import: `modules/dashboard/components/CustomDashboardWidgets.tsx` |
| `services/creative/EPKGeneratorService.ts` | needs implementation | creative EPK portal is a separate unwired persistence path; live marketing EPKGenerator exporter and publicist service already exist. |
| `modules/dashboard/components/StatsRibbon.tsx` | already connected | Production import: `modules/dashboard/components/CustomDashboardWidgets.tsx` |
| `modules/publishing/components/MultiDistributorProgress.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `modules/merchandise/components/ScenarioBuilder.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `services/intelligence/OCRService.ts` | needs implementation | Local CDN OCR path differs from backend ReceiptOCRService; no secure upload/processing consumer. |
| `modules/publishing/hooks/useEarnings.ts` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `service-worker.ts` | needs implementation | Vite PWA owns service-worker registration; do not register a second worker. |
| `modules/marketing/hooks/useTrackIngestion.ts` | needs implementation | No reachable production consumer confirmed. Must establish host, data authority and failure behavior before connecting. |
| `services/agent/orchestration/NegotiationOrchestrator.ts` | needs implementation | Single-agent AGREED substring ends bilateral negotiation; cannot represent agreement or human consent. |
| `modules/dashboard/components/KnowledgeBaseList.tsx` | already connected | Production import: `modules/dashboard/components/CustomDashboardWidgets.tsx` |
| `services/security/PrivateVaultService.ts` | needs implementation | Only dormant CEOSyncService consumes it; do not add a second vault without verified recovery semantics. |
| `services/video/VideoRenderOrchestrator.ts` | needs implementation | Superseded by explicit editor render through RenderService/private canonical project compilation. |
| `modules/creative/video/components/BriefingStep.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `services/audio/AudioVisualDirectionService.ts` | needs implementation | Separate acoustic-to-token judgment needs an explicit creative host and artist consent to apply direction. |
| `services/image/IntelligenceImagePromptService.ts` | needs implementation | Alternative prompt builders; EditingService already owns editing modes and prompt sanitation. |
| `services/knowledge/SamplePlatforms.ts` | needs implementation | sample_platforms data has no production catalog/curation contract. |
| `services/agent/orchestration/MastraService.ts` | needs implementation | Legacy linear graph adapter; WorkflowLab and orchestration/AgentGraphService are live graph authoring/execution. |
| `modules/core/components/RateLimitBackpressure.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `services/legal/DigitalSignatureService.ts` | needs implementation | Legacy external-envelope path; current split-sheet signing uses AgreementSigningService and server-owned receipts. |
| `services/audio/CopyrightFilterService.ts` | needs implementation | Registry access explicitly throws; needs secured fingerprint registry integration, not a clearance promise. |
| `services/marketing/PrintDispatchService.ts` | needs implementation | Writes print_jobs/promoter_pitches but has no confirmed dispatch contract; live print pipeline owns print work. |
| `services/distribution/YouTubeDataService.ts` | needs implementation | Requires OAuth2 provider authorization and a specific editing consumer; current distribution uses backend workers. |
| `hooks/useSonicBridge.ts` | connected | Connected: Desktop settings folder watcher; explicit start/stop, native request fence. |
| `services/legal/NotarizeService.ts` | needs implementation | All provider operations throw; secured notarization backend and provider contract absent. |
| `modules/onboarding/components/WhiteGloveIngestionHub.tsx` | already connected | Production import: `modules/files/FileDashboard.tsx` |
| `services/social/SocialPostingService.ts` | needs implementation | No reachable production consumer confirmed. Must establish host, data authority and failure behavior before connecting. |
| `services/distribution/proprietary-ingestion/EarningsProcessor.ts` | needs implementation | Barrel-exported but no live processing caller confirmed; backend earnings ingestion owns financial evidence. |
| `modules/observability/components/SchedulerStatusPanel.tsx` | already connected | Production import: `modules/observability/ObservabilityDashboard.tsx` |
| `services/distribution/proprietary-ingestion/IngestionIdentity.ts` | needs implementation | Barrel-exported but no live caller confirmed; current canonical IdentifierService owns identifiers. |
| `services/distribution/BatchDeliveryService.ts` | needs implementation | No authenticated recipient-specific batch dispatcher; local filesystem APIs alone do not prove delivery. |
| `services/finance/MultiCurrencyService.ts` | needs implementation | No trusted rate feed writes setRates; Finance MultiCurrencyLedger is the live surface. |
| `services/legal/PandaDocService.ts` | needs implementation | Only dormant DigitalSignatureService and LODService reference it. No artist signing consumer; current split sheets are in-app. |
| `components/agent/StreamingAgentCard.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `services/publishing/LODService.ts` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `services/agent/AgentAPIClient.ts` | needs implementation | Unauthenticated /api/agent/{id}/trigger path lacks matching gateway; live AgentService owns execution. |
| `services/collaboration/CollaborationService.ts` | needs implementation | Separate session model is not wired to current Meeting Rooms membership/rules contract. |
| `services/distribution/SubmissionTriageService.ts` | needs implementation | REJECT_SILENT/AUTO_APPROVE guesses cannot substitute for release admission; no submission review consumer. |
| `services/distribution/distrokid/DistroKidPackageBuilder.ts` | needs implementation | Legacy browser filesystem package path; current DistributionService and package builder registry own packaging. |
| `services/agent/AgentContextBridge.ts` | needs implementation | Legacy instrument quota/client approval bridge; current AgentExecutor/ToolPoolAssembler owns tools and server authority. |
| `types/UserMemory.ts` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `services/distribution/cdbaby/CDBabyPackageBuilder.ts` | needs implementation | Legacy browser filesystem package path; current distributor adapter owns packaging. |
| `services/security/CEOSyncService.ts` | needs implementation | Bulk client backup/restore requires validated owner-scoped schema, encrypted object rules, conflict and overwrite UX. |
| `components/shared/LanguageSelector.tsx` | already connected | Production import: `modules/settings/settings-panel/AppearanceSection.tsx` |
| `modules/merchandise/components/ShowroomStage.tsx` | needs implementation | No reachable production consumer confirmed. Must establish host, data authority and failure behavior before connecting. |
| `services/audio/ClientPitchTracker.ts` | needs implementation | Unnormalized autocorrelation and fixed half-second notes are not verified transcription; composition_drafts lacks consumer. |
| `services/distribution/VinylPressingService.ts` | needs implementation | Campaign storage is not manufacturing fulfillment; provider/order/payment contracts absent. |
| `modules/agent/components/SecurityDashboard.tsx` | needs implementation | Hardcoded Armor Active badge is unsupported; observability uses actual service state. |
| `services/catalog/SemanticCatalogFilterService.ts` | connected | Connected: CatalogSearchTab explicit mood/style search, all loaded tracks batched, text fallback disclosed. |
| `modules/merchandise/components/PerformanceOverlay.tsx` | needs implementation | Dev-only fixed overlay needs explicit diagnostic toggle; not artist functionality. |
| `services/legal/LegalAuditService.ts` | needs implementation | Client-authored root ledger is not authoritative evidence; current agreements store server signature receipts. |
| `modules/touring/hooks/useTourGeo.ts` | needs implementation | Only dormant TourGeoService data; touring dashboard has current location/routing surfaces. |
| `services/agent/SessionTools.ts` | needs implementation | Separate namespace queue model lacks active authenticated session caller; current Meeting Room/Boardroom dispatch owns context. |
| `services/agent/IndiiNucleus.ts` | needs implementation | Alternative orchestration stack; active AgentService context pipeline already owns routing/memory. |
| `services/distribution/proprietary-ingestion/validation/ingestionSchema.ts` | needs implementation | Alternative schema with no consumer; current shared conformance checks own acceptance. |
| `services/video/VeoTimelineIngestBridge.ts` | connected | Connected: GeneratedScenesImport in VideoEditor; measured segments, atomic append and undo, account/project fence. |
| `modules/marketing/tools.ts` | needs implementation | No reachable production consumer confirmed. Must establish host, data authority and failure behavior before connecting. |
| `services/agent/memory/MemoryInboxWatcher.ts` | needs implementation | Automatic filesystem ingestion needs opt-in, selected authorized path and correct account lifecycle; not enabled implicitly. |
| `services/intelligence/M5LocalFirstService.ts` | needs implementation | Preferences have no actual local inference transport consumer; do not promise local privacy via a toggle. |
| `services/analytics/EventBusService.ts` | needs implementation | Duplicate analytics bus; core/events and server BOS event relay are current consumers. |
| `hooks/usePowerMonitor.ts` | connected | Connected: background CanvasRenderer battery/reduced-motion frame loop. |
| `services/agent/memory/MemorySearch.ts` | needs implementation | Scores only a recent bounded subset and swallows read failure; dashboard and AlwaysOnMemoryEngine already provide live memory retrieval. |
| `services/agent/memory/WikiLinter.ts` | removed (ISSUE-1794) | `services/agent/memory/WikiCompiler.ts` invokes lint. |
| `services/distribution/types/persistence.ts` | needs implementation | No reachable production consumer confirmed. Must establish host, data authority and failure behavior before connecting. |
| `services/legal/LegalArchiverService.ts` | needs implementation | Root legal_agreements collection lacks a deployed read/write contract; current immutable agreement records live under users/{uid}/agreements. |
| `services/distribution/symphonic/SymphonicPackageBuilder.ts` | needs implementation | Legacy browser filesystem package path; current distributor adapter owns packaging. |
| `modules/distribution/components/ReleaseStatusList.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `core/theme/departmentRegistry.ts` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `services/intelligence/graph/types.ts` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `modules/desktop/components/DesktopWidget.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `modules/core/components/GodModeCanvas.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `modules/core/components/GenerativeUIMorpher.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `services/intelligence/graph/AgentGraphService.ts` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `modules/publicist/components/StatsTicker.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `modules/touring/services/TourGeoService.ts` | needs implementation | Synthetic generated heatmap data is not a real audience source. |
| `services/audio/export/DAWExportService.ts` | needs implementation | No artist export host; verify generated file interoperability before adding another exporter. |
| `services/agent/WorkflowCoordinator.ts` | needs implementation | Returns DELEGATED_TO_AGENT sentinel without execution; superseded by AgentService. |
| `hooks/useGestures.ts` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `modules/creative/video/components/IdeaStep.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `hooks/useE2EEncryption.ts` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `modules/merchandise/components/MerchCanvas.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `modules/publishing/components/EarningsBreakdown.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `hooks/useNetworkQuality.ts` | connected | Connected: Files video preload and DailyItem hover preview honor Data Saver. |
| `modules/distribution/components/TerritoryRightsPanel.tsx` | needs implementation | Delivery mapper ignores territory-specific splits; requires signed rights model and server/DSP mapping before exposing override controls. |
| `services/design/templates.ts` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `utils/test-harness.ts` | removed (ISSUE-1794) | Debug/stress harness or stub; not an artist-facing feature. |
| `services/distribution/proprietary-ingestion/DDEXStressTest.ts` | removed (ISSUE-1794) | Debug/stress harness or stub; not an artist-facing feature. |
| `modules/distribution/verify-ui.ts` | removed (ISSUE-1794) | Debug/stress harness or stub; not an artist-facing feature. |
| `services/security/verify-credentials.ts` | removed (ISSUE-1794) | Debug/stress harness or stub; not an artist-facing feature. |
| `lib/promptSanitizer.ts` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `services/intelligence/observability/TraceService.ts` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `components/shared/GlobalKeyboardShortcuts2.tsx` | removed (ISSUE-1794) | No production import; current module implements this surface. Retained for comparison; no automatic replacement. |
| `hooks/useReducedMotion.ts` | reusable helper | No current production import. Retained; use only where its contract is required, rather than add a duplicate behavior. |
| `hooks/useVirtualList.ts` | reusable helper | No current production import. Retained; use only where its contract is required, rather than add a duplicate behavior. |
| `hooks/useLazyLoad.tsx` | reusable helper | No current production import. Retained; use only where its contract is required, rather than add a duplicate behavior. |
| `hooks/useKeyboardNav.ts` | reusable helper | No current production import. Retained; use only where its contract is required, rather than add a duplicate behavior. |
| `hooks/useSessionTimeout.ts` | reusable helper | No current production import. Retained; use only where its contract is required, rather than add a duplicate behavior. |
| `lib/formatters.ts` | reusable helper | No current production import. Retained; use only where its contract is required, rather than add a duplicate behavior. |
| `utils/geocode.ts` | reusable helper | No current production import. Retained; use only where its contract is required, rather than add a duplicate behavior. |
| `utils/classNameUtils.ts` | reusable helper | No current production import. Retained; use only where its contract is required, rather than add a duplicate behavior. |
| `core/config/branding.ts` | reusable helper | No current production import. Retained; use only where its contract is required, rather than add a duplicate behavior. |
| `services/analytics/analytics-queries.ts` | reusable helper | No current production import. Retained; use only where its contract is required, rather than add a duplicate behavior. |
| `services/agent/tools/shared/ToolValidator.ts` | reusable helper | No current production import. Retained; use only where its contract is required, rather than add a duplicate behavior. |
| `services/agent/specialists/debug-tools.ts` | removed (ISSUE-1794) | Debug/stress harness or stub; not an artist-facing feature. |
| `modules/registration/adapters/automationResult.ts` | reusable helper | No current production import. Retained; use only where its contract is required, rather than add a duplicate behavior. |
