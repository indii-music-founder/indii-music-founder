# Dead-code candidates — 2026-11-28

Generated from an import-reachability scan of `packages/renderer/src` (roots: `src/main.tsx`, `src/startupWatchdog.ts`, workers; aliases `@/`, `@agents/`, `@shared/`, `@indii/shared`; dynamic `import()`, `new URL(..., import.meta.url)` and `import.meta.glob` followed). Each file below is imported by **nothing** — not the app, not tests, not storybook, not other packages, not build config. TypeSafe Jev (`jev-latest`) classified each one; it labelled these as finished-looking features that were never wired in, so they are a product decision rather than safe cleanup.

Tracking: `.agent/test_ledger/OPEN_ISSUES_V4.md` ISSUE-1726. Batch 1 (21 unused helpers/duplicates, ISSUE-1725) is already removed.

**Decide per row (109 files, ~13.6k lines):** wire it in, or delete it. Rows marked † import each other, so delete them together.

Not listed here (separate decisions, same scan):
- 110 files / ~17.6k lines reachable **only from tests**, plus ~94 test files (~10k lines) that exist only to test them.
- 36 of 97 judgments in `config/typesafeJudgments.ts` (~4.7k lines) with no production caller.
- ~3.5k lines of copies of `packages/shared` code in `renderer` and `firebase` (foundry, DDEX types, subscription tiers, creative schemas) that should import `@indii/shared`.
- ~152 MB of tracked non-code: `archive/`, `ft_export/`, `artifacts/`, `videos/` (one 24 MB WAV is stored twice).

Kept on purpose (not candidates): `services/web3/**` (deferred infrastructure), `*.d.ts` ambient types, fixtures, storybook, `config/i18n.ts`, and files referenced from outside the renderer.

| Lines | File (under `packages/renderer/src/`) |
| ---: | --- |
| 228 | `components/agent/ReflectionPanel.tsx` |
| 194 | `components/agent/StreamingAgentCard.tsx` |
| 113 | `components/layout/ModuleDashboard.tsx` |
| 152 | `components/shared/DoNotSellToggle.tsx` |
| 43 | `components/shared/LanguageSelector.tsx` |
| 101 | `components/shared/SessionTimeoutOverlay.tsx` |
| 69 | `core/components/ApiKeyErrorModal.tsx` |
| 101 | `core/components/SidecarStatus.tsx` |
| 49 | `core/components/ui/ThemeToggle.tsx` |
| 210 | `core/theme/departmentRegistry.ts` |
| 60 | `hooks/useE2EEncryption.ts` |
| 188 | `hooks/useGestures.ts` |
| 31 | `hooks/useLanguage.ts` |
| 50 | `hooks/useNetworkQuality.ts` |
| 51 | `hooks/usePowerMonitor.ts` |
| 97 | `hooks/useSonicBridge.ts` |
| 101 | `modules/agent/components/SecurityDashboard.tsx` |
| 21 | `modules/core/components/CinematicTransition.tsx` |
| 63 | `modules/core/components/GenerativeUIMorpher.tsx` |
| 54 | `modules/core/components/GodModeCanvas.tsx` |
| 33 | `modules/core/components/RateLimitBackpressure.tsx` |
| 222 | `modules/creative/components/ImageSubMenu.tsx` |
| 142 | `modules/creative/components/veo/VeoSettingsPanel.tsx` |
| 83 | `modules/creative/video/components/BriefingStep.tsx` |
| 49 | `modules/creative/video/components/IdeaStep.tsx` |
| 69 | `modules/dashboard/components/ChatMessages.tsx` |
| 102 | `modules/dashboard/components/DataStorageManager.tsx` |
| 71 | `modules/dashboard/components/KnowledgeBaseList.tsx` |
| 152 | `modules/dashboard/components/OrganizationSelector.tsx` |
| 166 | `modules/dashboard/components/RecentProjects.tsx` |
| 99 | `modules/dashboard/components/StatsRibbon.tsx` |
| 42 | `modules/debug/useErrorReporting.ts` |
| 32 | `modules/desktop/components/DesktopWidget.tsx` |
| 128 | `modules/distribution/components/ReleaseStatusList.tsx` |
| 268 | `modules/distribution/components/TerritoryRightsPanel.tsx` |
| 376 | `modules/marketing/components/IntelligenceEnhancePostModal.tsx` |
| 54 | `modules/marketing/hooks/useTrackIngestion.ts` |
| 61 | `modules/marketing/tools.ts` |
| 218 | `modules/merchandise/components/MerchCanvas.tsx` |
| 61 | `modules/merchandise/components/PerformanceOverlay.tsx` |
| 81 | `modules/merchandise/components/RecentDesignItem.tsx` |
| 110 | `modules/merchandise/components/ScenarioBuilder.tsx` |
| 132 | `modules/merchandise/components/ShowroomStage.tsx` |
| 75 | `modules/merchandise/hooks/usePerformanceMonitor.ts` |
| 192 | `modules/observability/components/CircuitBreakerPanel.tsx` |
| 316 | `modules/observability/components/SchedulerStatusPanel.tsx` |
| 147 | `modules/onboarding/components/WhiteGloveIngestionHub.tsx` |
| 33 | `modules/publicist/components/StatsTicker.tsx` |
| 113 | `modules/publishing/components/EarningsBreakdown.tsx` |
| 182 | `modules/publishing/components/MultiDistributorProgress.tsx` |
| 60 | `modules/publishing/hooks/useDistributorConnections.ts` |
| 36 | `modules/publishing/hooks/useEarnings.ts` |
| 92 | `modules/settings/components/DownloadHub.tsx` |
| 199 | `modules/social/components/UserProfileHeader.tsx` |
| 38 | `modules/touring/hooks/useTourGeo.ts` |
| 169 | `modules/touring/services/TourGeoService.ts` |
| 194 | `service-worker.ts` |
| 81 | `services/agent/AgentAPIClient.ts` |
| 282 | `services/agent/AgentContextBridge.ts` |
| 191 | `services/agent/IndiiNucleus.ts` |
| 215 | `services/agent/SessionTools.ts` |
| 168 | `services/agent/WorkflowCoordinator.ts` |
| 237 | `services/agent/memory/MemoryInboxWatcher.ts` |
| 484 | `services/agent/memory/MemorySearch.ts` |
| 70 | `services/agent/memory/WikiLinter.ts` |
| 94 | `services/agent/orchestration/MastraService.ts` |
| 121 | `services/agent/orchestration/NegotiationOrchestrator.ts` |
| 131 | `services/analytics/EventBusService.ts` |
| 27 | `services/audio/AudioVisualDirectionService.ts` |
| 84 | `services/audio/ClientPitchTracker.ts` |
| 63 | `services/audio/CopyrightFilterService.ts` |
| 194 | `services/audio/export/DAWExportService.ts` |
| 50 | `services/catalog/SemanticCatalogFilterService.ts` |
| 131 | `services/collaboration/CollaborationService.ts` |
| 74 | `services/creative/EPKGeneratorService.ts` |
| 238 | `services/design/templates.ts` |
| 103 | `services/distribution/BatchDeliveryService.ts` |
| 43 | `services/distribution/SubmissionTriageService.ts` |
| 105 | `services/distribution/VinylPressingService.ts` |
| 264 | `services/distribution/YouTubeDataService.ts` |
| 107 | `services/distribution/cdbaby/CDBabyPackageBuilder.ts` |
| 108 | `services/distribution/distrokid/DistroKidPackageBuilder.ts` |
| 128 | `services/distribution/proprietary-ingestion/EarningsProcessor.ts` |
| 147 | `services/distribution/proprietary-ingestion/IngestionIdentity.ts` |
| 233 | `services/distribution/proprietary-ingestion/validation/ingestionSchema.ts` |
| 102 | `services/distribution/symphonic/SymphonicPackageBuilder.ts` |
| 60 | `services/distribution/types/persistence.ts` |
| 61 | `services/finance/MultiCurrencyService.ts` |
| 91 | `services/image/IntelligenceImagePromptService.ts` |
| 242 | `services/intelligence/M5LocalFirstService.ts` |
| 43 | `services/intelligence/OCRService.ts` |
| 93 | `services/intelligence/graph/AgentGraphService.ts` † |
| 58 | `services/intelligence/graph/types.ts` † |
| 90 | `services/knowledge/SamplePlatforms.ts` |
| 97 | `services/legal/ContractSnippetStore.ts` |
| 115 | `services/legal/DigitalSignatureService.ts` |
| 71 | `services/legal/LegalArchiverService.ts` |
| 117 | `services/legal/LegalAuditService.ts` |
| 89 | `services/legal/NotarizeService.ts` |
| 133 | `services/legal/PandaDocService.ts` |
| 114 | `services/marketing/CommunityWebhookService.ts` |
| 74 | `services/marketing/PrintDispatchService.ts` |
| 116 | `services/publishing/LODService.ts` |
| 251 | `services/security/CEOSyncService.ts` |
| 187 | `services/security/PrivateVaultService.ts` |
| 104 | `services/social/SocialPostingService.ts` |
| 247 | `services/video/VeoTimelineIngestBridge.ts` |
| 66 | `services/video/VideoRenderOrchestrator.ts` |
| 184 | `types/UserMemory.ts` |
