# Full UI and functional audit: indii.music, 2026-12-06

**Run status:** IN PROGRESS. Step 1 (inventory from code) is complete and saved here before any live inspection. This file is updated after each screen so a later session can resume from the first row still marked PENDING.

This run finds and records. It fixes nothing and changes no app code. Every issue and every gap is an entry in `.agent/test_ledger/OPEN_ISSUES_V4.md`; this file only holds the header, the coverage ledger, the feature map and the fix order.

## 1. Header

| Field | Value |
|---|---|
| Date | 2026-12-06 (America/Detroit evening) |
| Code base read for Step 1 and Step 3 | `origin/main` at `6a7f3542f` ("docs(ledger): close ISSUE-1753 ... (#1120)"), the last fetched state of the Entire remote. The Entire remote helper is not installed in the sandbox that runs git, so a fresh fetch was not possible; re-check against live `origin/main` before publishing. |
| Task branch | `claude/full-ui-audit-2026-12-06`, in a separate worktree so your main checkout is untouched |
| Landing site | https://indii.music |
| Studio | https://app.indii.music (each module opens at `/<module id>`) |
| Browser | Claude desktop app built-in browser pane (persistent profile) |
| Accounts used and how they were created | TO FILL (see Step 2 notes below) |
| Plan the product shows | TO FILL |
| What stayed blocked | TO FILL |
| Packages inspected live | TO FILL (admin-dashboard, Electron shell and mobile/ are only inspected if reachable; otherwise BLOCKED) |

### Findings from building the inventory (recorded as issues or gaps in the ledger when confirmed)

- The brief names `core/moduleScreens.ts` and `MODULE_SCREENS`. Neither exists at `origin/main`. The module-to-screen map is `MODULE_COMPONENTS` in `packages/renderer/src/core/AppShell.tsx`; it covers all 46 ids in `MODULE_IDS`, and the lazy import beside each entry gives the screen file used in this ledger.
- `core/App.tsx` has no router table. Public studio routes are matched by path in `App.tsx` and `modules/mobile-remote/routing.ts`; module routes come from `hooks/useURLSync.ts`, which exposes only `distribution` and `finance` tabs through `?tab=`.
- On `app.indii.music`, any phone user agent is sent to the `/mobile-remote` Controller instead of the studio (`shouldUseMobileRemoteSurface`). Phone-width inspection of studio modules in production is therefore the Controller surface by design; studio layouts below 768 px can only be seen with a desktop user agent. This is recorded as a method limit, not scored against the app.
- The built-in browser tools return screenshots to the session but cannot write image files to disk. Evidence files in `.agent/artifacts/ui-audit-2026-12-06/` (gitignored) are therefore text captures (page text, accessibility tree, console and network records); screenshots are cited by the ledger row and step they show.
- Sidebar links reach 15 modules plus Home, Settings, Notes, Back the Vision and Founders. These modules have no sidebar entry and appear in the command menu only: files, history, screenwriter, project-canvas, marketplace, raw-converter, debug (to confirm live).

### Inventory totals

| Area | Count |
|---|---|
| Studio modules (`MODULE_IDS`) | 46: 20 reachable from the sidebar (15 department/office/intelligence entries plus Home, Settings, Notes, Back the Vision, Founders), 21 listed in `HIDDEN_MODULE_REASONS`, 7 reachable only through the command menu (files, history, marketplace, debug, screenwriter, raw-converter, project-canvas) |
| Overlay component files (`*Modal*`, `*Dialog*`, `*Drawer*`, `*Sheet*`, `*Wizard*`) | 77 |
| Shell surfaces that are not modules | 55 rows |
| Public and standalone studio routes | 11 rows (plus 11 legacy aliases) |
| Landing routes | 16 patterns; founder mode has 16 routes, general mode 15 (`/record` is founder-only); 17 home-page section rows |
| Other packages | admin-dashboard (11 rows), Electron shell, `mobile/` |
| Cloud Functions | 277 exported in `packages/firebase/src` |
| Firestore top-level collections | 287 in `firestore.rules` |


## 2. Coverage ledger

Status key: PASS, FAIL, BLOCKED, UNAVAILABLE, PENDING (not yet inspected), N/A. Desk = desktop width, Phone = phone width (on app.indii.music a phone user agent lands on the /mobile-remote Controller, see header). "Issues" are ISSUE numbers in `.agent/test_ledger/OPEN_ISSUES_V4.md`.

Totals across both widths: PENDING 860. Ledger rows: 430.

### 2.1 Studio modules (46 ids in MODULE_IDS)

| ID | Item | Where in code | Reached from | Desk | Phone | Issues | Notes |
|---|---|---|---|---|---|---|---|
| M-dashboard | Home (/dashboard) | `modules/dashboard/Dashboard` | Sidebar > Return to HQ; Cmd+K (Tools) | PENDING | PENDING |  | components: Dashboard, components/ActivityFeed, components/AgentHeader, components/AgentWorkspace, components/AssetSpotlight, components/ChatMessages, components/CustomDashboard, components/CustomDashboardWidgets, components/DataStorageManager, components/EmptyState, components/EntryOverlay, components/GlobalSettings, components/KnowledgeBaseList, components/OperationalApprovalGateBanner, components/OrganizationSelector, components/PlatformCard, components/QuickActions, components/RecentProjects, components/SalesAnalytics, components/StatsRibbon, components/StatusPill, components/WidgetEmptyState, components/WorkspaceCanvas |
| M-creative | Creative Director (/creative) | `modules/creative/CreativeStudio` | Sidebar > Manager's Office; Cmd+K (Manager's Office) | PENDING | PENDING |  | components: CreativeStudio, components/AgentCapabilityRegistry, components/AnnotationPalette, components/AutonomousLab, components/BrandCompliancePanel, components/BrandPromptAdditivesMenu, components/CandidateReview, components/CandidatesCarousel, components/CanvasActionRail, components/CanvasEditor/AdjustPanel, components/CanvasEditor/CanvasEditor, components/CanvasEditor/CutoutPanel, components/CanvasEditor/ExportBar, components/CanvasEditor/LayerList, components/CanvasEditor/PicturePanel, components/CanvasEditor/SavedArtworkPanel, components/CanvasEditor/TextPanel, components/CanvasEditorPortal, components/CanvasHeader, components/CanvasModePicker, components/CanvasToolbar, components/CanvasViewport, components/CharacterLibrary, components/CreativeCanvas, components/CreativeClipboard, components/CreativeGallery, components/CreativeJourney, components/CreativeNavbar, components/CreativeVideoPlayer, components/DirectGenerationTab, components/EditDefinitionsPanel, components/EndFrameSelector, components/ImageSubMenu, components/InfiniteCanvas, components/InfiniteCanvasHUD, components/IngredientDropZone, components/IntelligencePromptBuilder, components/LayersPanel, components/LikenessFusionPanel, components/PhotoSourcePanel, components/PlpBatchStatus, components/SequenceTimeline, components/ShowroomUI, components/StudioSettingsPanel, components/veo/IntelligencePromptInput, components/veo/VeoSettingsPanel, components/veo/VideoGenerationProgress, components/whisk/WhiskDropZone, components/whisk/WhiskPresetStyles, video/OmniWorkflow, video/VideoWorkflow, video/components/BlenderVideoPanel, video/components/BriefingStep, video/components/DailiesStrip, video/components/DailyItem, video/components/IdeaStep, video/components/ReviewStep, video/components/SessionIngestionPanel, video/components/SongIntakeQuestionnaire, video/components/StoryboardTimeline, video/components/VideoJsPlayer, video/components/VideoStage, video/components/ZoomableTimeline, video/editor/VideoEditor, video/editor/VideoPopout, video/editor/components/AudioWaveform, video/editor/components/EditorAssetLibrary, video/editor/components/GeneratedScenesImport, video/editor/components/NLETrackScrubCanvas, video/editor/components/Playhead, video/editor/components/SocialClipPanel, video/editor/components/TimeRuler, video/editor/components/TimelineClip, video/editor/components/TimelineTimecode, video/editor/components/TimelineTrack, video/editor/components/TrackList, video/editor/components/TreatmentPicker, video/editor/components/VideoChunkSlicerCard, video/editor/components/VideoEditorSidebar, video/editor/components/VideoPreview, video/editor/components/VideoPropertiesPanel, video/editor/components/VideoPropertyInputs, video/editor/components/VideoPropertySections, video/editor/components/VideoTimeline |
| M-legal | Legal Department (/legal) | `modules/legal/LegalDashboard` | Sidebar > Departments; Cmd+K (Departments) | PENDING | PENDING |  | components: LegalDashboard, collaborations/CollaborationsPage, components/ClaimsInboxTab, components/ContractLoadError, components/CreatorProtectionCenter, components/DMCANoticeGenerator, components/MyContracts, pages/LegalPages, signing/AgreementSigningPage |
| M-marketing | Marketing Department (/marketing) | `modules/marketing/MarketingDashboard` | Sidebar > Departments; Cmd+K (Departments) | PENDING | PENDING |  | components: MarketingDashboard, components/AdBuyingPanel, components/AgentSwarmDashboard, components/BrandInterview, components/BrandManager, components/CampaignCard, components/CampaignDashboard, components/CampaignDetail, components/CampaignList, components/CampaignManager, components/CommunityWebhookPanel, components/EPKGenerator, components/EmailMarketingPanel, components/FanDataEnrichment, components/InfluencerBountyBoard, components/IntelligencePredictionPanel, components/MarketingAssetGeneratorUI, components/MarketingSidebar, components/MarketingToolbar, components/MomentumTracker, components/MultiPlatformPoster, components/PreSaveCampaignBuilder, components/PreSaveLandingPage, components/SMSMarketingPanel, components/UnifiedAssetLibrary, components/brand-manager/BrandSubComponents, components/brand-manager/HealthPanel, components/brand-manager/IdentityPanel, components/brand-manager/ReleasePanel, components/brand-manager/VisualsPanel |
| M-workflow | Workflow Builder (/workflow) | `modules/workflow/WorkflowLab` | Sidebar > Intelligence & Automations; Cmd+K (Intelligence & Automations) | PENDING | PENDING |  | components: WorkflowLab, components/CustomNodes, components/UniversalNode, components/WorkflowEditor, components/WorkflowNodeInspector, components/WorkflowSidebarWidgets |
| M-knowledge | Knowledge Base (/knowledge) | `modules/knowledge/KnowledgeBase` | Sidebar > Intelligence & Automations; Cmd+K (Intelligence & Automations) | PENDING | PENDING |  | components: KnowledgeBase, components/DocumentCard, components/KnowledgeChat |
| M-road | Road/tour (/road) | `modules/touring/RoadManager` | Sidebar > Manager's Office; Cmd+K (Manager's Office) | PENDING | PENDING |  | components: RoadManager, components/OnTheRoadTab, components/PlanningTab, components/RiderChecklist, components/RoadManagerSidebar, components/RoadMode, components/SetlistAnalytics, components/TechnicalRiderGenerator, components/TourBookTab, components/TourMap, components/TourRouteOptimizer, components/VisaChecklist |
| M-social | Social Media Department (/social) | `modules/social/SocialDashboard` | hidden: folded into Marketing Department | PENDING | PENDING |  | components: SocialDashboard, components/InstagramHealthCard, components/InstagramInbox, components/SocialAnalyticsDashboard, components/SocialFeed, components/UserProfileHeader |
| M-brand | Brand Manager (/brand) | `modules/marketing/components/BrandManager` | hidden: folded into Marketing Department | PENDING | PENDING |  | components: MarketingDashboard, components/AdBuyingPanel, components/AgentSwarmDashboard, components/BrandInterview, components/BrandManager, components/CampaignCard, components/CampaignDashboard, components/CampaignDetail, components/CampaignList, components/CampaignManager, components/CommunityWebhookPanel, components/EPKGenerator, components/EmailMarketingPanel, components/FanDataEnrichment, components/InfluencerBountyBoard, components/IntelligencePredictionPanel, components/MarketingAssetGeneratorUI, components/MarketingSidebar, components/MarketingToolbar, components/MomentumTracker, components/MultiPlatformPoster, components/PreSaveCampaignBuilder, components/PreSaveLandingPage, components/SMSMarketingPanel, components/UnifiedAssetLibrary, components/brand-manager/BrandSubComponents, components/brand-manager/HealthPanel, components/brand-manager/IdentityPanel, components/brand-manager/ReleasePanel, components/brand-manager/VisualsPanel |
| M-campaign | Campaign Manager (/campaign) | `modules/marketing/components/CampaignDashboard` | hidden: duplicate of Marketing Department | PENDING | PENDING |  | components: MarketingDashboard, components/AdBuyingPanel, components/AgentSwarmDashboard, components/BrandInterview, components/BrandManager, components/CampaignCard, components/CampaignDashboard, components/CampaignDetail, components/CampaignList, components/CampaignManager, components/CommunityWebhookPanel, components/EPKGenerator, components/EmailMarketingPanel, components/FanDataEnrichment, components/InfluencerBountyBoard, components/IntelligencePredictionPanel, components/MarketingAssetGeneratorUI, components/MarketingSidebar, components/MarketingToolbar, components/MomentumTracker, components/MultiPlatformPoster, components/PreSaveCampaignBuilder, components/PreSaveLandingPage, components/SMSMarketingPanel, components/UnifiedAssetLibrary, components/brand-manager/BrandSubComponents, components/brand-manager/HealthPanel, components/brand-manager/IdentityPanel, components/brand-manager/ReleasePanel, components/brand-manager/VisualsPanel |
| M-publicist | Publicist (/publicist) | `modules/publicist/PublicistDashboard` | hidden: folded into Marketing Department | PENDING | PENDING |  | components: PublicistDashboard, components/CampaignCard, components/ContactList, components/StatsTicker, components/SuperfanCRM |
| M-publishing | Publishing Department (/publishing) | `modules/publishing/PublishingDashboard` | Sidebar > Departments; Cmd+K (Departments) | PENDING | PENDING |  | components: PublishingDashboard, components/AnalyticsCharts, components/DistributorStrip, components/EarningsBreakdown, components/MechanicalRoyaltyPanel, components/MultiDistributorProgress, components/OfflineBanner, components/PayoutHistory, components/PublishingErrorBoundary, components/PublishingSkeleton, components/ReleaseDetailPage, components/ReleaseDisclosureStep, components/ReleaseHarnessWorkspace, components/ReleaseListView, components/ReleasePayoutSchedulePanel, components/ReleaseSplitDetailsEditor, components/ReleaseStatusCard |
| M-finance | Finance Department (/finance) | `modules/finance/FinanceDashboard` | Sidebar > Departments; Cmd+K (Departments) | PENDING | PENDING |  | components: FinanceDashboard, components/AnomalyDetector, components/AuditLogsPanel, components/BudgetVsActuals, components/EarningsDashboard, components/EarningsTable, components/ExpenseItem, components/ExpenseTracker, components/FormatFoundryModule, components/HiddenCostHarnessPanel, components/LabelDealRecoupment, components/MerchTable, components/MerchandiseAnalytics, components/MerchandiseDashboard, components/MultiCurrencyLedger, components/PayoutBatchesPanel, components/PlanVsActualPanel, components/ReceiptOCR, components/ReleaseBudgetPlanner, components/RevenueChart, components/RevenueProjections, components/RevenueView, components/RoyaltiesPrediction, components/StripeConnectOnboarding, components/SubscriptionTab, components/TaxFormCollection, components/WaterfallChart, pages/TaxFormUploadPage |
| M-licensing | Licensing Department (/licensing) | `modules/licensing/LicensingDashboard` | Sidebar > Departments; Cmd+K (Departments) | PENDING | PENDING |  | components: LicensingDashboard, components/CatalogSearchTab, components/EmptyActionState, components/LicensingWidgets, components/MicroLicensingPortal, components/SyncBriefMatcher |
| M-onboarding | Onboarding (/onboarding) | `modules/onboarding/pages/OnboardingPage` | hidden: onboarding flow | PENDING | PENDING |  | components: components/BrandKitPreview, components/GenerativeUIComponents, components/ProfileProgressPanel, components/StepStepper, components/WhiteGloveIngestionHub, pages/OnboardingPage |
| M-select-org | Select Organization (/select-org) | `modules/select-org/SelectOrg` | hidden: organization selection flow | PENDING | PENDING |  | components: SelectOrg |
| M-agent | Booking Agent (/agent) | `modules/agent/components/AgentDashboard` | Sidebar > Manager's Office; Cmd+K (Manager's Office) | PENDING | PENDING |  | components: components/AgentDashboard, components/AgentLoopMonitor, components/AgentSidebar, components/AgentToolbar, components/InboxTab, components/ScoutControls, components/ScoutMapVisualization, components/SecurityDashboard, components/SpecialistSelector, components/TaskTracker, components/VenueCard |
| M-distribution | Distribution Department (/distribution) | `modules/distribution/DistributionDashboard` | Sidebar > Departments; Cmd+K (Departments) | PENDING | PENDING |  | components: DistributionDashboard, components/AuthorityInfoPanel, components/AuthorityPanel, components/BankPanel, components/DeliveryHealthPanel, components/DistributorCard, components/DistributorConnectionsPanel, components/DistributorCredentialsPanel, components/DistributorQuickView, components/FastPathSongIngestionCard, components/KeysPanel, components/KeysStatusPanel, components/QCPanel, components/QCQuickPanel, components/QCVisualizer, components/QuickLinksPanel, components/RegistrationChecklistPanel, components/ReleaseStatusCard, components/ReleaseStatusList, components/ReleasesContent, components/StatusLight, components/TerritoryRightsPanel, components/TransferPanel, components/TransmissionMonitor |
| M-files | Files (/files) | `modules/files/FileDashboard` | Cmd+K (Tools) | PENDING | PENDING |  | components: FileDashboard, FilePreview, components/DetailRow, components/FileTree, components/NavItem, components/StorageMedia |
| M-merch | Art & Merch Dept (/merch) | `modules/merchandise/MerchStudio` | Sidebar > Departments; Cmd+K (Departments) | PENDING | PENDING |  | components: MerchDashboard, MerchDesigner, MerchStudio, components/AssetLibrary, components/BlockchainLedger, components/DesignCanvas, components/EnhancedShowroom, components/InventoryTracker, components/KeyboardShortcuts, components/LayersPanel, components/Layout, components/ManufacturingPanel, components/MerchButton, components/MerchCanvas, components/MerchCard, components/PODIntegrationPanel, components/PerformanceOverlay, components/PricingEngine, components/ProMerch, components/RecentDesignItem, components/ScenarioBuilder, components/ShowroomStage, components/SmartContractGenerator, components/StandardMerch, components/StandardProductCard, components/TemplatePicker, components/TokenGatedPreview, components/TopSellingProductItem, components/VersionHistory, components/WalletConnectPanel |
| M-marketplace | Marketplace (/marketplace) | `modules/marketplace` | Cmd+K (Tools) | PENDING | PENDING |  | components: components/MarketplaceStorefront, components/ProductCard, index |
| M-observability | Observability (/observability) | `modules/observability/ObservabilityDashboard` | hidden: internal ops dashboard | PENDING | PENDING |  | components: AdminLockScreen, ObservabilityDashboard, components/CircuitBreakerPanel, components/HealthPanel, components/MetricsDashboard, components/SchedulerStatusPanel |
| M-history | History & Vault (/history) | `modules/history/HistoryDashboard` | Cmd+K (Tools) | PENDING | PENDING |  | components: HistoryDashboard, components/FilterItem |
| M-notes | Notes (/notes) | `modules/notes/NotesModule` | Sidebar > Quick Notes (cmd+J, opens drawer); hidden: folded into Knowledge Base | PENDING | PENDING |  | components: NotesModule |
| M-debug | Debug (/debug) | `modules/debug/MultimodalGauntlet` | Cmd+K (Tools) | PENDING | PENDING |  | components: MultimodalGauntlet, components/GauntletPreview, components/GauntletStep |
| M-investor | Investor (/investor) | `modules/investor/InvestorPortal` | hidden: investor deep link | PENDING | PENDING |  | components: InvestorPortal |
| M-capture | Capture (/capture) | `modules/capture/GhostCapture` | hidden: standalone capture deep link | PENDING | PENDING |  | components: GhostCapture, QuickCapture, components/CaptureButtons, components/CapturePreview, components/ContactFormFields |
| M-memory | Memory (/memory) | `modules/memory/MemoryDashboard` | hidden: folded into Knowledge Base (dev) | PENDING | PENDING |  | components: MemoryDashboard |
| M-settings | Settings (/settings) | `modules/settings/SettingsPanel` | Sidebar > Settings (cmd+,); Cmd+K (Tools) | PENDING | PENDING |  | components: SettingsPanel, components/AuditLogDashboard, components/DownloadHub, components/FounderBadge, components/SonicBridgePanel, settings-panel/AppearanceSection, settings-panel/AutomationSection, settings-panel/ConnectionsSection, settings-panel/DesktopSection, settings-panel/MasterPlaybookSection, settings-panel/NotificationsSection, settings-panel/PersonaFadersSection, settings-panel/PrivacySection, settings-panel/ProfileSection, settings-panel/RemoteSection, settings-panel/SecuritySection, settings-panel/SettingsShared, settings-panel/WalletSection |
| M-mobile-remote | Mobile Remote (/mobile-remote) | `modules/mobile-remote/MobileRemote` | hidden: phone remote shell (/remote) | PENDING | PENDING |  | components: MobileRemote, MobileRemoteProviders, components/AgentChat, components/ApprovalQueue, components/CommandPad, components/EncounterFeedView, components/GenerationMonitor, components/IpadSurfacePrompt, components/JevRemoteHintBar, components/QuickCaptureView, components/RelayFeedAlert, components/SettingsView, components/StatusDashboard, components/StreamView, components/StudioWorkView, components/TransportBar, components/VoiceTextViewingStage |
| M-analytics | Analytics (/analytics) | `modules/analytics/GrowthIntelligenceDashboard` | hidden: folded into Marketing Department | PENDING | PENDING |  | components: GrowthIntelligenceDashboard, components/AlertsPanel, components/CustomizableAnalyticsDashboard, components/GrowthPatternsPanel, components/InstagramOAuthCallback, components/MetricsGrid, components/PlatformBreakdown, components/PlatformConnector, components/PlatformOAuthCallback, components/RegionalMap, components/StreamGrowthChart, components/TrackSelector, components/ViralScorePanel |
| M-desktop | Desktop (/desktop) | `modules/desktop/DesktopDashboard` | hidden: desktop shell | PENDING | PENDING |  | components: DesktopDashboard, components/DesktopWidget, components/SettingCard |
| M-founders-checkout | Back the Vision (/founders-checkout) | `modules/founders/FoundersCheckout` | Sidebar > Back the Vision; hidden: dedicated founders CTA | PENDING | PENDING |  | components: FoundersCheckout, FoundersPortal, FoundersRecognition |
| M-founders-portal | Founder Portal (/founders-portal) | `modules/founders/FoundersPortal` | hidden: post-checkout deep link | PENDING | PENDING |  | components: FoundersCheckout, FoundersPortal, FoundersRecognition |
| M-sign | Sign Split Sheet (/sign) | `modules/legal/signing/AgreementSigningPage` | hidden: single-use signing link (/sign#t=…) | PENDING | PENDING |  | components: LegalDashboard, collaborations/CollaborationsPage, components/ClaimsInboxTab, components/ContractLoadError, components/CreatorProtectionCenter, components/DMCANoticeGenerator, components/MyContracts, pages/LegalPages, signing/AgreementSigningPage |
| M-collaborations | Your Split Sheets (/collaborations) | `modules/legal/collaborations/CollaborationsPage` | hidden: collaborator page, reached after signing (/collaborations) | PENDING | PENDING |  | components: LegalDashboard, collaborations/CollaborationsPage, components/ClaimsInboxTab, components/ContractLoadError, components/CreatorProtectionCenter, components/DMCANoticeGenerator, components/MyContracts, pages/LegalPages, signing/AgreementSigningPage |
| M-founders-recognition | Founders (/founders-recognition) | `modules/founders/FoundersRecognition` | Sidebar > Founders; Cmd+K (Founders) | PENDING | PENDING |  | components: FoundersCheckout, FoundersPortal, FoundersRecognition |
| M-video-popout | Video Popout (/video-popout) | `modules/creative/video/editor/VideoPopout` | hidden: video popout window | PENDING | PENDING |  | components: CreativeStudio, components/AgentCapabilityRegistry, components/AnnotationPalette, components/AutonomousLab, components/BrandCompliancePanel, components/BrandPromptAdditivesMenu, components/CandidateReview, components/CandidatesCarousel, components/CanvasActionRail, components/CanvasEditor/AdjustPanel, components/CanvasEditor/CanvasEditor, components/CanvasEditor/CutoutPanel, components/CanvasEditor/ExportBar, components/CanvasEditor/LayerList, components/CanvasEditor/PicturePanel, components/CanvasEditor/SavedArtworkPanel, components/CanvasEditor/TextPanel, components/CanvasEditorPortal, components/CanvasHeader, components/CanvasModePicker, components/CanvasToolbar, components/CanvasViewport, components/CharacterLibrary, components/CreativeCanvas, components/CreativeClipboard, components/CreativeGallery, components/CreativeJourney, components/CreativeNavbar, components/CreativeVideoPlayer, components/DirectGenerationTab, components/EditDefinitionsPanel, components/EndFrameSelector, components/ImageSubMenu, components/InfiniteCanvas, components/InfiniteCanvasHUD, components/IngredientDropZone, components/IntelligencePromptBuilder, components/LayersPanel, components/LikenessFusionPanel, components/PhotoSourcePanel, components/PlpBatchStatus, components/SequenceTimeline, components/ShowroomUI, components/StudioSettingsPanel, components/veo/IntelligencePromptInput, components/veo/VeoSettingsPanel, components/veo/VideoGenerationProgress, components/whisk/WhiskDropZone, components/whisk/WhiskPresetStyles, video/OmniWorkflow, video/VideoWorkflow, video/components/BlenderVideoPanel, video/components/BriefingStep, video/components/DailiesStrip, video/components/DailyItem, video/components/IdeaStep, video/components/ReviewStep, video/components/SessionIngestionPanel, video/components/SongIntakeQuestionnaire, video/components/StoryboardTimeline, video/components/VideoJsPlayer, video/components/VideoStage, video/components/ZoomableTimeline, video/editor/VideoEditor, video/editor/VideoPopout, video/editor/components/AudioWaveform, video/editor/components/EditorAssetLibrary, video/editor/components/GeneratedScenesImport, video/editor/components/NLETrackScrubCanvas, video/editor/components/Playhead, video/editor/components/SocialClipPanel, video/editor/components/TimeRuler, video/editor/components/TimelineClip, video/editor/components/TimelineTimecode, video/editor/components/TimelineTrack, video/editor/components/TrackList, video/editor/components/TreatmentPicker, video/editor/components/VideoChunkSlicerCard, video/editor/components/VideoEditorSidebar, video/editor/components/VideoPreview, video/editor/components/VideoPropertiesPanel, video/editor/components/VideoPropertyInputs, video/editor/components/VideoPropertySections, video/editor/components/VideoTimeline |
| M-registration | Registration Center (/registration) | `modules/registration/RegistrationCenter` | Sidebar > Departments; Cmd+K (Departments) | PENDING | PENDING |  | components: RegistrationCenter, components/CanonicalCatalogIntelligenceSummary, components/CatalogRail, components/CatalogVisibilityPanel, components/FounderReadinessPanel, components/HostedRightsViewport, components/OrgStatusCard, components/RegistrationAutonomousRail, components/RegistrationForm, components/RightsFilingWorkspace, components/SocietyDeliveryPanel, components/SocietyRegistrationWorkspace, components/SocietyTransportAdmin |
| M-security | Security Agent (/security) | `modules/security/SecurityDashboard` | Sidebar > Departments; Cmd+K (Departments) | PENDING | PENDING |  | components: AccessControlPane, AgentEncryptionPane, ApiCredentialsPane, SecurityDashboard, VisualVerificationsPane |
| M-devops | DevOps (/devops) | `modules/devops/DevopsDashboard` | hidden: internal ops dashboard | PENDING | PENDING |  | components: DevopsDashboard, components/ErrorReportsPanel |
| M-screenwriter | Screenwriter (/screenwriter) | `modules/screenwriter/ScreenwriterDashboard` | Cmd+K (Tools) | PENDING | PENDING |  | components: ScreenwriterDashboard |
| M-crm | CRM (/crm) | `modules/crm/CRMDashboard` | hidden: folded into Marketing Department | PENDING | PENDING |  | components: CRMDashboard |
| M-raw-converter | RAW Converter (/raw-converter) | `modules/raw-converter/RawConverterModule` | Cmd+K (Tools) | PENDING | PENDING |  | components: RawConverterModule |
| M-project-canvas | Project Canvas (/project-canvas) | `modules/project-canvas/ProjectCanvas` | Cmd+K (Tools) | PENDING | PENDING |  | components: ProjectCanvas, components/CanvasHUD, components/CanvasToolbar, components/blocks/AgentOutputBlock, components/blocks/AssetBlock, components/blocks/ClusterBlock, components/blocks/DocumentBlock, components/blocks/FrameBlock, components/blocks/LODBlock, components/blocks/NoteBlock, components/blocks/ProjectEntityBlock, components/blocks/TextBlock, components/blocks/WorkflowBlock, components/blocks/WorkflowRunBlock, components/edges/CanvasEdgeLayer, components/presence/CanvasPresenceLayer |
| M-meeting-rooms | Meeting Rooms (/meeting-rooms) | `modules/meeting-rooms/MeetingRoomsModule` | Sidebar > Intelligence & Automations; Cmd+K (Intelligence & Automations) | PENDING | PENDING |  | components: MeetingRoomsModule, components/MeetingRoomMemoryPanel, components/MeetingRoomSidebar |

### 2.2 Tabs and views found in code (heuristic; live UI is authoritative)

| ID | Item | Where in code | Reached from | Desk | Phone | Issues | Notes |
|---|---|---|---|---|---|---|---|
| T-dashboard-agent | dashboard > agent | `modules/dashboard` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-dashboard-context | dashboard > context | `modules/dashboard` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-assets | creative > assets | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-canvas | creative > canvas | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-chunks | creative > chunks | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-context | creative > context | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-controls | creative > controls | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-decision | creative > decision | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-direct | creative > direct | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-director | creative > director | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-editor | creative > editor | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-gallery | creative > gallery | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-generate | creative > generate | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-intake | creative > intake | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-lab | creative > lab | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-omni | creative > omni | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-preview | creative > preview | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-project | creative > project | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-prompts | creative > prompts | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-showroom | creative > showroom | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-storyboard | creative > storyboard | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-studio | creative > studio | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-tracks | creative > tracks | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-upload | creative > upload | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-versions | creative > versions | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-creative-video_production | creative > video_production | `modules/creative` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-legal-analyzer | legal > analyzer | `modules/legal` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-legal-claims | legal > claims | `modules/legal` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-legal-composition | legal > composition | `modules/legal` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-legal-contracts | legal > contracts | `modules/legal` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-legal-counsel | legal > counsel | `modules/legal` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-legal-dmca | legal > dmca | `modules/legal` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-legal-protection | legal > protection | `modules/legal` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-ad-buying | marketing > ad-buying | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-analytics | marketing > analytics | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-asset-generator | marketing > asset-generator | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-auto-poster | marketing > auto-poster | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-brand | marketing > brand | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-builder | marketing > builder | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-campaigns | marketing > campaigns | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-community | marketing > community | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-crm | marketing > crm | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-departments | marketing > departments | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-email | marketing > email | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-epk | marketing > epk | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-fan-data | marketing > fan-data | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-grid | marketing > grid | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-health | marketing > health | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-identity | marketing > identity | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-influencers | marketing > influencers | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-interview | marketing > interview | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-list | marketing > list | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-momentum | marketing > momentum | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-overview | marketing > overview | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-pre-save | marketing > pre-save | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-publicist | marketing > publicist | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-release | marketing > release | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-sms | marketing > sms | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-social | marketing > social | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-swarm | marketing > swarm | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-timeline | marketing > timeline | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-marketing-visuals | marketing > visuals | `modules/marketing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-knowledge-knowledge | knowledge > knowledge | `modules/knowledge` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-knowledge-memory | knowledge > memory | `modules/knowledge` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-knowledge-notes | knowledge > notes | `modules/knowledge` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-touring-day-sheets | touring > day-sheets | `modules/touring` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-touring-insights | touring > insights | `modules/touring` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-touring-international | touring > international | `modules/touring` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-touring-on-the-road | touring > on-the-road | `modules/touring` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-touring-plan | touring > plan | `modules/touring` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-touring-tech-rider | touring > tech-rider | `modules/touring` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-touring-tour-book | touring > tour-book | `modules/touring` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-social-comments | social > comments | `modules/social` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-social-dm | social > dm | `modules/social` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publicist-campaigns | publicist > campaigns | `modules/publicist` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publicist-contacts | publicist > contacts | `modules/publicist` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publicist-email | publicist > email | `modules/publicist` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publicist-generating | publicist > generating | `modules/publicist` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publicist-grid | publicist > grid | `modules/publicist` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publicist-input | publicist > input | `modules/publicist` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publicist-list | publicist > list | `modules/publicist` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publicist-press | publicist > press | `modules/publicist` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publicist-results | publicist > results | `modules/publicist` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publicist-social | publicist > social | `modules/publicist` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publicist-superfans | publicist > superfans | `modules/publicist` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publishing-analytics | publishing > analytics | `modules/publishing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publishing-assets | publishing > assets | `modules/publishing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publishing-catalog | publishing > catalog | `modules/publishing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publishing-finance | publishing > finance | `modules/publishing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publishing-grid | publishing > grid | `modules/publishing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publishing-list | publishing > list | `modules/publishing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publishing-mechanical | publishing > mechanical | `modules/publishing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publishing-platform | publishing > platform | `modules/publishing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-publishing-territory | publishing > territory | `modules/publishing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-anomaly | finance > anomaly | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-audit | finance > audit | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-budget | finance > budget | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-currency | finance > currency | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-earnings | finance > earnings | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-expenses | finance > expenses | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-forensics | finance > forensics | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-hidden-costs | finance > hidden-costs | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-merch | finance > merch | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-onboarding | finance > onboarding | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-overview | finance > overview | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-payouts | finance > payouts | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-platforms | finance > platforms | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-receipts | finance > receipts | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-recoupment | finance > recoupment | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-release-budget | finance > release-budget | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-releases | finance > releases | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-royalties | finance > royalties | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-splits | finance > splits | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-subscription | finance > subscription | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-finance-tax | finance > tax | `modules/finance` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-licensing-briefs | licensing > briefs | `modules/licensing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-licensing-catalog | licensing > catalog | `modules/licensing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-licensing-micro | licensing > micro | `modules/licensing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-licensing-overview | licensing > overview | `modules/licensing` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-agent-campaigns | agent > campaigns | `modules/agent` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-agent-chat | agent > chat | `modules/agent` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-agent-inbox | agent > inbox | `modules/agent` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-agent-loops | agent > loops | `modules/agent` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-agent-scout | agent > scout | `modules/agent` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-agent-tasks | agent > tasks | `modules/agent` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-distribution-TAX | distribution > TAX | `modules/distribution` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-distribution-WATERFALL | distribution > WATERFALL | `modules/distribution` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-distribution-acoustic | distribution > acoustic | `modules/distribution` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-distribution-authority | distribution > authority | `modules/distribution` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-distribution-bank | distribution > bank | `modules/distribution` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-distribution-brain | distribution > brain | `modules/distribution` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-distribution-connections | distribution > connections | `modules/distribution` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-distribution-identity | distribution > identity | `modules/distribution` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-distribution-keys | distribution > keys | `modules/distribution` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-distribution-metadata | distribution > metadata | `modules/distribution` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-distribution-releases | distribution > releases | `modules/distribution` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-distribution-technical | distribution > technical | `modules/distribution` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-distribution-transmission | distribution > transmission | `modules/distribution` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-files-active | files > active | `modules/files` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-files-grid | files > grid | `modules/files` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-files-import | files > import | `modules/files` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-files-list | files > list | `modules/files` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-files-trash | files > trash | `modules/files` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-merchandise-design | merchandise > design | `modules/merchandise` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-memory-directives | memory > directives | `modules/memory` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-memory-feed | memory > feed | `modules/memory` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-memory-ingest | memory > ingest | `modules/memory` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-memory-query | memory > query | `modules/memory` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-mobile-remote-actions | mobile-remote > actions | `modules/mobile-remote` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-mobile-remote-boardroom | mobile-remote > boardroom | `modules/mobile-remote` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-mobile-remote-capture | mobile-remote > capture | `modules/mobile-remote` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-mobile-remote-chat | mobile-remote > chat | `modules/mobile-remote` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-mobile-remote-generate | mobile-remote > generate | `modules/mobile-remote` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-mobile-remote-home | mobile-remote > home | `modules/mobile-remote` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-mobile-remote-outputs | mobile-remote > outputs | `modules/mobile-remote` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-mobile-remote-stream | mobile-remote > stream | `modules/mobile-remote` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-mobile-remote-studio | mobile-remote > studio | `modules/mobile-remote` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-analytics-alerts | analytics > alerts | `modules/analytics` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-analytics-custom | analytics > custom | `modules/analytics` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-analytics-overview | analytics > overview | `modules/analytics` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-analytics-patterns | analytics > patterns | `modules/analytics` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-analytics-platforms | analytics > platforms | `modules/analytics` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-analytics-regions | analytics > regions | `modules/analytics` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-founders-downloads | founders > downloads | `modules/founders` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-founders-inbox | founders > inbox | `modules/founders` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-registration-filing | registration > filing | `modules/registration` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-registration-founder | registration > founder | `modules/registration` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-registration-society | registration > society | `modules/registration` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-registration-tracks | registration > tracks | `modules/registration` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-registration-visibility | registration > visibility | `modules/registration` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-devops-cicd | devops > cicd | `modules/devops` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-devops-credentials | devops > credentials | `modules/devops` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-devops-observability | devops > observability | `modules/devops` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-devops-reports | devops > reports | `modules/devops` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-devops-testing | devops > testing | `modules/devops` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-screenwriter-scriptwriter | screenwriter > scriptwriter | `modules/screenwriter` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-screenwriter-storyboard | screenwriter > storyboard | `modules/screenwriter` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-screenwriter-veoprompts | screenwriter > veoprompts | `modules/screenwriter` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-project-canvas-assets | project-canvas > assets | `modules/project-canvas` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-project-canvas-create_note | project-canvas > create_note | `modules/project-canvas` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-project-canvas-notes | project-canvas > notes | `modules/project-canvas` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-project-canvas-workflows | project-canvas > workflows | `modules/project-canvas` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-meeting-rooms-browser | meeting-rooms > browser | `modules/meeting-rooms` |  | PENDING | PENDING |  | code hint; live UI is authoritative |
| T-meeting-rooms-module | meeting-rooms > module | `modules/meeting-rooms` |  | PENDING | PENDING |  | code hint; live UI is authoritative |

### 2.3 Overlays (modals, dialogs, drawers, sheets, wizards: 77 component files)

| ID | Item | Where in code | Reached from | Desk | Phone | Issues | Notes |
|---|---|---|---|---|---|---|---|
| O-InstrumentApprovalModal | InstrumentApprovalModal [shell/shared] | `components/instruments/InstrumentApprovalModal.tsx` |  | PENDING | PENDING |  |  |
| O-ShareSheet | ShareSheet [shell/shared] | `components/share/ShareSheet.tsx` |  | PENDING | PENDING |  |  |
| O-AddTaxCollaboratorDialog | AddTaxCollaboratorDialog [shell/shared] | `components/ui/AddTaxCollaboratorDialog.tsx` |  | PENDING | PENDING |  |  |
| O-AlertDialog | AlertDialog [shell/shared] | `components/ui/AlertDialog.tsx` |  | PENDING | PENDING |  |  |
| O-CampaignConfigDialog | CampaignConfigDialog [shell/shared] | `components/ui/CampaignConfigDialog.tsx` |  | PENDING | PENDING |  |  |
| O-ConfirmDialog | ConfirmDialog [shell/shared] | `components/ui/ConfirmDialog.tsx` |  | PENDING | PENDING |  |  |
| O-CreateCampaignDialog | CreateCampaignDialog [shell/shared] | `components/ui/CreateCampaignDialog.tsx` |  | PENDING | PENDING |  |  |
| O-Modal | Modal [shell/shared] | `components/ui/Modal.tsx` |  | PENDING | PENDING |  |  |
| O-PrintSpecDialog | PrintSpecDialog [shell/shared] | `components/ui/PrintSpecDialog.tsx` |  | PENDING | PENDING |  |  |
| O-PromptDialog | PromptDialog [shell/shared] | `components/ui/PromptDialog.tsx` |  | PENDING | PENDING |  |  |
| O-WalletConnectDialog | WalletConnectDialog [shell/shared] | `components/ui/WalletConnectDialog.tsx` |  | PENDING | PENDING |  |  |
| O-ApiKeyErrorModal | ApiKeyErrorModal [shell/shared] | `core/components/ApiKeyErrorModal.tsx` |  | PENDING | PENDING |  |  |
| O-ApprovalModal | ApprovalModal [shell/shared] | `core/components/ApprovalModal.tsx` |  | PENDING | PENDING |  |  |
| O-CallSheetRenderer | CallSheetRenderer [shell/shared] | `core/components/CallSheetRenderer.tsx` |  | PENDING | PENDING |  |  |
| O-CostWarningModal | CostWarningModal [shell/shared] | `core/components/CostWarningModal.tsx` |  | PENDING | PENDING |  |  |
| O-PlatformWalkthroughModal | PlatformWalkthroughModal [analytics] | `modules/analytics/components/PlatformWalkthroughModal.tsx` |  | PENDING | PENDING |  |  |
| O-MobileParticipantDrawer | MobileParticipantDrawer [boardroom] | `modules/boardroom/components/MobileParticipantDrawer.tsx` |  | PENDING | PENDING |  |  |
| O-BrandAssetsDrawer | BrandAssetsDrawer [creative] | `modules/creative/components/BrandAssetsDrawer.tsx` |  | PENDING | PENDING |  |  |
| O-DesignHistoryDrawer | DesignHistoryDrawer [creative] | `modules/creative/components/DesignHistoryDrawer.tsx` |  | PENDING | PENDING |  |  |
| O-FreeMiniCampaignModal | FreeMiniCampaignModal [creative] | `modules/creative/components/FreeMiniCampaignModal.tsx` |  | PENDING | PENDING |  |  |
| O-HistoryDrawer | HistoryDrawer [creative] | `modules/creative/components/HistoryDrawer.tsx` |  | PENDING | PENDING |  |  |
| O-PromptHistoryDrawer | PromptHistoryDrawer [creative] | `modules/creative/components/PromptHistoryDrawer.tsx` |  | PENDING | PENDING |  |  |
| O-FrameSelectionModal | FrameSelectionModal [creative] | `modules/creative/video/components/FrameSelectionModal.tsx` |  | PENDING | PENDING |  |  |
| O-NewProjectModal | NewProjectModal [dashboard] | `modules/dashboard/components/NewProjectModal.tsx` |  | PENDING | PENDING |  |  |
| O-BugReportDialog | BugReportDialog [debug] | `modules/debug/BugReportDialog.tsx` |  | PENDING | PENDING |  |  |
| O-ConnectDistributorModal | ConnectDistributorModal [distribution] | `modules/distribution/components/ConnectDistributorModal.tsx` |  | PENDING | PENDING |  |  |
| O-SubmitReleaseModal | SubmitReleaseModal [distribution] | `modules/distribution/components/SubmitReleaseModal.tsx` |  | PENDING | PENDING |  |  |
| O-ExpenseManualEntryModal | ExpenseManualEntryModal [finance] | `modules/finance/components/ExpenseManualEntryModal.tsx` |  | PENDING | PENDING |  |  |
| O-SplitSheetEscrow | SplitSheetEscrow [finance] | `modules/finance/components/SplitSheetEscrow.tsx` |  | PENDING | PENDING |  |  |
| O-CopyrightRegistrationModal | CopyrightRegistrationModal [legal] | `modules/legal/components/CopyrightRegistrationModal.tsx` |  | PENDING | PENDING |  |  |
| O-SplitSheetGeneratorModal | SplitSheetGeneratorModal [legal] | `modules/legal/components/SplitSheetGeneratorModal.tsx` |  | PENDING | PENDING |  |  |
| O-SplitSheetSigningPanel | SplitSheetSigningPanel [legal] | `modules/legal/signing/SplitSheetSigningPanel.tsx` |  | PENDING | PENDING |  |  |
| O-CreateCampaignModal | CreateCampaignModal [marketing] | `modules/marketing/components/CreateCampaignModal.tsx` |  | PENDING | PENDING |  |  |
| O-EditableCopyModal | EditableCopyModal [marketing] | `modules/marketing/components/EditableCopyModal.tsx` |  | PENDING | PENDING |  |  |
| O-IntelligenceCampaignModal | IntelligenceCampaignModal [marketing] | `modules/marketing/components/IntelligenceCampaignModal.tsx` |  | PENDING | PENDING |  |  |
| O-IntelligenceEnhancePostModal | IntelligenceEnhancePostModal [marketing] | `modules/marketing/components/IntelligenceEnhancePostModal.tsx` |  | PENDING | PENDING |  |  |
| O-IntelligenceImageBatchModal | IntelligenceImageBatchModal [marketing] | `modules/marketing/components/IntelligenceImageBatchModal.tsx` |  | PENDING | PENDING |  |  |
| O-CreateProductModal | CreateProductModal [marketplace] | `modules/marketplace/components/CreateProductModal.tsx` |  | PENDING | PENDING |  |  |
| O-CreateMeetingRoomModal | CreateMeetingRoomModal [meeting-rooms] | `modules/meeting-rooms/components/CreateMeetingRoomModal.tsx` |  | PENDING | PENDING |  |  |
| O-MeetingRoomRosterDrawer | MeetingRoomRosterDrawer [meeting-rooms] | `modules/meeting-rooms/components/MeetingRoomRosterDrawer.tsx` |  | PENDING | PENDING |  |  |
| O-AutonomousGenerationDialog | AutonomousGenerationDialog [merchandise] | `modules/merchandise/components/AutonomousGenerationDialog.tsx` |  | PENDING | PENDING |  |  |
| O-DropCampaignWizard | DropCampaignWizard [merchandise] | `modules/merchandise/components/DropCampaignWizard.tsx` |  | PENDING | PENDING |  |  |
| O-ExportDialog | ExportDialog [merchandise] | `modules/merchandise/components/ExportDialog.tsx` |  | PENDING | PENDING |  |  |
| O-ArtistShareCardModal | ArtistShareCardModal [mobile-remote] | `modules/mobile-remote/components/ArtistShareCardModal.tsx` |  | PENDING | PENDING |  |  |
| O-CameraViewfinderModal | CameraViewfinderModal [mobile-remote] | `modules/mobile-remote/components/CameraViewfinderModal.tsx` |  | PENDING | PENDING |  |  |
| O-MobileMileageModal | MobileMileageModal [mobile-remote] | `modules/mobile-remote/components/MobileMileageModal.tsx` |  | PENDING | PENDING |  |  |
| O-QuickContactModal | QuickContactModal [mobile-remote] | `modules/mobile-remote/components/QuickContactModal.tsx` |  | PENDING | PENDING |  |  |
| O-QuickNotesDrawer | QuickNotesDrawer [notes] | `modules/notes/components/QuickNotesDrawer.tsx` |  | PENDING | PENDING |  |  |
| O-OnboardingModal | OnboardingModal [onboarding] | `modules/onboarding/OnboardingModal.tsx` |  | PENDING | PENDING |  |  |
| O-CanvasCommentModal | CanvasCommentModal [project-canvas] | `modules/project-canvas/components/comments/CanvasCommentModal.tsx` |  | PENDING | PENDING |  |  |
| O-AddEntityModal | AddEntityModal [project-canvas] | `modules/project-canvas/components/modals/AddEntityModal.tsx` |  | PENDING | PENDING |  |  |
| O-CanvasSnapshotModal | CanvasSnapshotModal [project-canvas] | `modules/project-canvas/components/modals/CanvasSnapshotModal.tsx` |  | PENDING | PENDING |  |  |
| O-LifecycleTemplateModal | LifecycleTemplateModal [project-canvas] | `modules/project-canvas/components/modals/LifecycleTemplateModal.tsx` |  | PENDING | PENDING |  |  |
| O-PromoteToWorkflowModal | PromoteToWorkflowModal [project-canvas] | `modules/project-canvas/components/modals/PromoteToWorkflowModal.tsx` |  | PENDING | PENDING |  |  |
| O-VersionComparisonModal | VersionComparisonModal [project-canvas] | `modules/project-canvas/components/modals/VersionComparisonModal.tsx` |  | PENDING | PENDING |  |  |
| O-CampaignDetailsModal | CampaignDetailsModal [publicist] | `modules/publicist/components/CampaignDetailsModal.tsx` |  | PENDING | PENDING |  |  |
| O-ContactDetailsModal | ContactDetailsModal [publicist] | `modules/publicist/components/ContactDetailsModal.tsx` |  | PENDING | PENDING |  |  |
| O-CreateCampaignModal | CreateCampaignModal [publicist] | `modules/publicist/components/CreateCampaignModal.tsx` |  | PENDING | PENDING |  |  |
| O-CreateContactModal | CreateContactModal [publicist] | `modules/publicist/components/CreateContactModal.tsx` |  | PENDING | PENDING |  |  |
| O-PitchDraftingModal | PitchDraftingModal [publicist] | `modules/publicist/components/PitchDraftingModal.tsx` |  | PENDING | PENDING |  |  |
| O-ProTipsModal | ProTipsModal [publicist] | `modules/publicist/components/ProTipsModal.tsx` |  | PENDING | PENDING |  |  |
| O-ReleaseKitModal | ReleaseKitModal [publicist] | `modules/publicist/components/ReleaseKitModal.tsx` |  | PENDING | PENDING |  |  |
| O-DSRUploadModal | DSRUploadModal [publishing] | `modules/publishing/components/DSRUploadModal.tsx` |  | PENDING | PENDING |  |  |
| O-ReleaseWizard | ReleaseWizard [publishing] | `modules/publishing/components/ReleaseWizard.tsx` |  | PENDING | PENDING |  |  |
| O-ValidationRequirementsModal | ValidationRequirementsModal [publishing] | `modules/publishing/components/ValidationRequirementsModal.tsx` |  | PENDING | PENDING |  |  |
| O-RegistrationSheet | RegistrationSheet [registration] | `modules/registration/components/RegistrationSheet.tsx` |  | PENDING | PENDING |  |  |
| O-RightsCopilotModal | RightsCopilotModal [registration] | `modules/registration/components/RightsCopilotModal.tsx` |  | PENDING | PENDING |  |  |
| O-RightsRegistrationWalkthroughModal | RightsRegistrationWalkthroughModal [registration] | `modules/registration/components/RightsRegistrationWalkthroughModal.tsx` |  | PENDING | PENDING |  |  |
| O-SettingsModal | SettingsModal [settings] | `modules/settings/components/SettingsModal.tsx` |  | PENDING | PENDING |  |  |
| O-AccountCreationWizard | AccountCreationWizard [social] | `modules/social/components/AccountCreationWizard.tsx` |  | PENDING | PENDING |  |  |
| O-CreatePostModal | CreatePostModal [social] | `modules/social/components/CreatePostModal.tsx` |  | PENDING | PENDING |  |  |
| O-ProductPickerModal | ProductPickerModal [social] | `modules/social/components/ProductPickerModal.tsx` |  | PENDING | PENDING |  |  |
| O-DaySheetModal | DaySheetModal [touring] | `modules/touring/components/DaySheetModal.tsx` |  | PENDING | PENDING |  |  |
| O-WorkflowGeneratorModal | WorkflowGeneratorModal [workflow] | `modules/workflow/components/WorkflowGeneratorModal.tsx` |  | PENDING | PENDING |  |  |
| O-WorkflowLoadModal | WorkflowLoadModal [workflow] | `modules/workflow/components/WorkflowLoadModal.tsx` |  | PENDING | PENDING |  |  |
| O-WorkflowTemplateModal | WorkflowTemplateModal [workflow] | `modules/workflow/components/WorkflowTemplateModal.tsx` |  | PENDING | PENDING |  |  |
| O-RightsEditorDialog | RightsEditorDialog [shell/shared] | `services/assets/RightsEditorDialog.tsx` |  | PENDING | PENDING |  |  |

### 2.4 Public and standalone studio routes

| ID | Item | Where in code | Reached from | Desk | Phone | Issues | Notes |
|---|---|---|---|---|---|---|---|
| R-1 | /privacy and /legal/privacy - Public Privacy Policy page | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PENDING |  |  |
| R-2 | /terms and /legal/terms - Public Terms of Service page | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PENDING |  |  |
| R-3 | /tax-form-upload - Tax form upload page (public) | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PENDING |  |  |
| R-4 | /presave/:campaignId - Pre-save landing page (public) | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PENDING |  |  |
| R-5 | /auth/instagram/callback - Instagram OAuth callback | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PENDING |  |  |
| R-6 | /auth/spotify/callback - Spotify OAuth callback | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PENDING |  |  |
| R-7 | /auth/tiktok/callback - TikTok OAuth callback | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PENDING |  |  |
| R-8 | /mobile-remote - Mobile Remote Controller surface (canonical on app.indii.music; all phone UAs land here) | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PENDING |  |  |
| R-9 | /login, /signin, /signup, /register - Studio sign-in/sign-up bypass paths (UnauthenticatedApp > LoginForm) | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PENDING |  |  |
| R-10 | / (signed out) - Studio LoginForm | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PENDING |  |  |
| R-11 | / (signed in) - Studio shell at dashboard | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PENDING |  |  |

### 2.5 Legacy URL aliases (ROUTE_ALIASES)

| ID | Item | Where in code | Reached from | Desk | Phone | Issues | Notes |
|---|---|---|---|---|---|---|---|
| A-controller | /controller -> /mobile-remote | `hooks/useURLSync.ts` |  | PENDING | PENDING |  |  |
| A-remote | /remote -> /mobile-remote | `hooks/useURLSync.ts` |  | PENDING | PENDING |  |  |
| A-social-media | /social-media -> /social | `hooks/useURLSync.ts` |  | PENDING | PENDING |  |  |
| A-socials | /socials -> /social | `hooks/useURLSync.ts` |  | PENDING | PENDING |  |  |
| A-video | /video -> /creative | `hooks/useURLSync.ts` |  | PENDING | PENDING |  |  |
| A-video-producer | /video-producer -> /creative | `hooks/useURLSync.ts` |  | PENDING | PENDING |  |  |
| A-video-studio | /video-studio -> /creative | `hooks/useURLSync.ts` |  | PENDING | PENDING |  |  |
| A-creative-director | /creative-director -> /creative | `hooks/useURLSync.ts` |  | PENDING | PENDING |  |  |
| A-knowledge-base | /knowledge-base -> /knowledge | `hooks/useURLSync.ts` |  | PENDING | PENDING |  |  |
| A-audio-analyzer | /audio-analyzer -> /distribution?tab=qc | `hooks/useURLSync.ts` |  | PENDING | PENDING |  |  |
| A-format-foundry | /format-foundry -> /finance?tab=forensics | `hooks/useURLSync.ts` |  | PENDING | PENDING |  |  |

### 2.6 Studio shell surfaces that are not modules

| ID | Item | Where in code | Reached from | Desk | Phone | Issues | Notes |
|---|---|---|---|---|---|---|---|
| S-01 | Sidebar (expanded and collapsed) | `core/components/Sidebar.tsx` |  | PENDING | PENDING |  | Main navigation, collapse/expand, profile block, online dot |
| S-02 | Sidebar: Return to HQ | `Sidebar.tsx` |  | PENDING | PENDING |  |  |
| S-03 | Sidebar: Search / Command Menu button | `Sidebar.tsx` |  | PENDING | PENDING |  |  |
| S-04 | Sidebar: Enter Boardroom button | `Sidebar.tsx` |  | PENDING | PENDING |  |  |
| S-05 | Sidebar: Privacy Gate (biometric) toggle | `core/components/ui/BiometricToggle.tsx` |  | PENDING | PENDING |  |  |
| S-06 | Sidebar: Project list | `core/components/sidebar/ProjectList.tsx` |  | PENDING | PENDING |  |  |
| S-07 | Sidebar: Agent Canvas toggle | `core/components/AgentCanvasToggle.tsx` |  | PENDING | PENDING |  |  |
| S-08 | Sidebar: Back the Vision / Founders buttons | `Sidebar.tsx` |  | PENDING | PENDING |  |  |
| S-09 | Sidebar: Quick Notes and Settings buttons | `Sidebar.tsx` |  | PENDING | PENDING |  |  |
| S-10 | Boardroom (module + 23 components) | `modules/boardroom/BoardroomModule.tsx` |  | PENDING | PENDING |  | tabs hint: artifacts, assets, browser, canvas, feed, plans, presets, resources, team |
| S-11 | Agent Canvas panel | `core/components/AgentCanvasPanel.tsx` |  | PENDING | PENDING |  |  |
| S-12 | Right panel (container) | `core/components/RightPanel.tsx` |  | PENDING | PENDING |  |  |
| S-13 | Right panel: Artifacts | `core/components/right-panel/ArtifactsPanel.tsx` |  | PENDING | PENDING |  |  |
| S-14 | Right panel: Assets | `right-panel/AssetsPanel.tsx` |  | PENDING | PENDING |  |  |
| S-15 | Right panel: Knowledge | `right-panel/KnowledgePanel.tsx` |  | PENDING | PENDING |  |  |
| S-16 | Right panel: Marketing | `right-panel/MarketingPanel.tsx` |  | PENDING | PENDING |  |  |
| S-17 | Right panel: Studio Controls | `right-panel/StudioControlsPanel.tsx` |  | PENDING | PENDING |  |  |
| S-18 | Right panel: Tool Approvals | `right-panel/ToolApprovalsPanel.tsx` |  | PENDING | PENDING |  |  |
| S-19 | Right panel: Workflow | `right-panel/WorkflowPanel.tsx` |  | PENDING | PENDING |  |  |
| S-20 | Right panel: Workflow Execution History | `right-panel/WorkflowExecutionHistory.tsx` |  | PENDING | PENDING |  |  |
| S-21 | Cmd+K command menu (UnifiedCommandMenu) | `components/shared/UnifiedCommandMenu.tsx` |  | PENDING | PENDING |  |  |
| S-22 | Command bar / prompt area | `core/components/command-bar/*` |  | PENDING | PENDING |  | PromptArea, TypeaheadMenu, AttachmentList, TalkButton, LiveConversationButton |
| S-23 | Chat overlay | `core/components/ChatOverlay.tsx` |  | PENDING | PENDING |  | with chat/* renderers: ChatMessage, PlanCard, ThoughtChain, ToolOutputRenderer, annotators |
| S-24 | Conversation history list | `core/components/ConversationHistoryList.tsx` |  | PENDING | PENDING |  |  |
| S-25 | Agent selector / switcher strip | `core/components/AgentSelector.tsx, AgentSwitcherStrip.tsx` |  | PENDING | PENDING |  |  |
| S-26 | Task plan widget | `core/components/TaskPlanWidget.tsx` |  | PENDING | PENDING |  |  |
| S-27 | Mobile tab bar | `core/components/MobileTabBar.tsx` |  | PENDING | PENDING |  |  |
| S-28 | Mobile header | `core/components/MobileHeader.tsx` |  | PENDING | PENDING |  |  |
| S-29 | Smart next-action banner | `components/layout/SmartNextActionBanner.tsx` |  | PENDING | PENDING |  |  |
| S-30 | Upload queue monitor | `components/shared/UploadQueueMonitor.tsx` |  | PENDING | PENDING |  |  |
| S-31 | Background job monitor | `components/shared/BackgroundJobMonitor.tsx` |  | PENDING | PENDING |  |  |
| S-32 | Audio PIP player | `components/shared/AudioPIPPlayer.tsx` |  | PENDING | PENDING |  |  |
| S-33 | Global drop zone | `components/shared/GlobalDropZone.tsx` |  | PENDING | PENDING |  |  |
| S-34 | Global keyboard shortcuts modal | `components/shared/GlobalKeyboardShortcuts.tsx` |  | PENDING | PENDING |  |  |
| S-35 | First-run tour | `components/shared/FirstRunTour.tsx` |  | PENDING | PENDING |  |  |
| S-36 | Cookie consent banner | `components/shared/CookieConsentBanner.tsx` |  | PENDING | PENDING |  |  |
| S-37 | PWA install prompt | `components/PWAInstallPrompt.tsx` |  | PENDING | PENDING |  |  |
| S-38 | Updater monitor | `core/components/UpdaterMonitor.tsx` |  | PENDING | PENDING |  | Electron only |
| S-39 | Agent feedback widget | `components/ui/AgentFeedbackWidget.tsx` |  | PENDING | PENDING |  |  |
| S-40 | Present-mode hint | `core/presentMode` |  | PENDING | PENDING |  |  |
| S-41 | Guest gate (Account required) | `AppShell.tsx GuestGate` |  | PENDING | PENDING |  | commercial modules: distribution, licensing, merch, publishing |
| S-42 | Upgrade gate | `AppShell.tsx UpgradeGate` |  | PENDING | PENDING |  | plan-locked modules |
| S-43 | Gated module fallback | `core/components/GatedModuleFallback.tsx` |  | PENDING | PENDING |  | feature-flag gated |
| S-44 | Organization access denied screen | `AppShell.tsx` |  | PENDING | PENDING |  | role lacks access |
| S-45 | Module error boundary | `core/components/ModuleErrorBoundary.tsx` |  | PENDING | PENDING |  |  |
| S-46 | Biometric gate | `core/components/auth/BiometricGate.tsx` |  | PENDING | PENDING |  |  |
| S-47 | Studio LoginForm | `core/components/auth/LoginForm.tsx` |  | PENDING | PENDING |  |  |
| S-48 | Share target handler | `core/components/ShareTargetHandler.tsx` |  | PENDING | PENDING |  |  |
| S-49 | Session timeout overlay | `components/shared/SessionTimeoutOverlay.tsx` |  | PENDING | PENDING |  |  |
| S-50 | Celebration moment | `CelebrationMoment` |  | PENDING | PENDING |  |  |
| S-51 | Cookie / privacy settings panel | `components/shared/PrivacySettingsPanel.tsx, DoNotSellToggle.tsx, LanguageSelector.tsx` |  | PENDING | PENDING |  |  |
| S-52 | Empty-state and skeleton components | `components/shared/EmptyState.tsx, ActionableEmptyState.tsx, SkeletonLoader.tsx` |  | PENDING | PENDING |  |  |
| S-53 | Transmission monitor | `modules/distribution/components/TransmissionMonitor.tsx` |  | PENDING | PENDING |  | rendered by AppShell |
| S-54 | Sidecar status | `core/components/SidecarStatus.tsx` |  | PENDING | PENDING |  |  |
| S-55 | Bug report dialog (Ctrl+Shift+B / F) | `modules/debug/BugReportDialog.tsx` |  | PENDING | PENDING |  |  |

### 2.7 Landing site routes

| ID | Item | Where in code | Reached from | Desk | Phone | Issues | Notes |
|---|---|---|---|---|---|---|---|
| L-R01 | / (Home) - founder + general | `packages/landing/src/App.tsx` |  | PENDING | PENDING |  |  |
| L-R02 | /accept-invitation - both | `packages/landing/src/App.tsx` |  | PENDING | PENDING |  |  |
| L-R03 | /login - both | `packages/landing/src/App.tsx` |  | PENDING | PENDING |  |  |
| L-R04 | /signup - both | `packages/landing/src/App.tsx` |  | PENDING | PENDING |  |  |
| L-R05 | /reset-password - both | `packages/landing/src/App.tsx` |  | PENDING | PENDING |  |  |
| L-R06 | /verify-email - both | `packages/landing/src/App.tsx` |  | PENDING | PENDING |  |  |
| L-R07 | /passport - both | `packages/landing/src/App.tsx` |  | PENDING | PENDING |  |  |
| L-R08 | /artist-passport - both | `packages/landing/src/App.tsx` |  | PENDING | PENDING |  |  |
| L-R09 | /passport/r/:code - both | `packages/landing/src/App.tsx` |  | PENDING | PENDING |  |  |
| L-R10 | /s/:section - both (share redirect) | `packages/landing/src/App.tsx` |  | PENDING | PENDING |  |  |
| L-R11 | /n/:hook - both (share redirect) | `packages/landing/src/App.tsx` |  | PENDING | PENDING |  |  |
| L-R12 | /login-bridge - both | `packages/landing/src/App.tsx` |  | PENDING | PENDING |  |  |
| L-R13 | /privacy - both | `packages/landing/src/App.tsx` |  | PENDING | PENDING |  |  |
| L-R14 | /terms - both | `packages/landing/src/App.tsx` |  | PENDING | PENDING |  |  |
| L-R15 | /record - founder mode only (FieldRecorder) | `packages/landing/src/App.tsx` |  | PENDING | PENDING |  |  |
| L-R16 | * (NotFound) - both | `packages/landing/src/App.tsx` |  | PENDING | PENDING |  |  |

### 2.8 Landing home-page sections

| ID | Item | Where in code | Reached from | Desk | Phone | Issues | Notes |
|---|---|---|---|---|---|---|---|
| L-H01 | Announcement bar + nav | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |
| L-H02 | Hero (+ screenshot carousel) | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |
| L-H03 | Waitlist section (when preview off) | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |
| L-H04 | #now-what | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |
| L-H05 | #detroit (founder only) | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |
| L-H06 | Thesis section (founder only) + Thesis crawl overlay | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |
| L-H07 | #legacy-shift | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |
| L-H08 | #capabilities (AgentGrid) | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |
| L-H09 | #overlooked-work | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |
| L-H10 | #conductor | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |
| L-H11 | #studio-preview | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |
| L-H12 | #principles | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |
| L-H13 | Onboarding section (founder only) | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |
| L-H14 | #founder-access (+ royalty calculator) | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |
| L-H15 | #pricing | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |
| L-H16 | Footer (+ founder interest/contact action) | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |
| L-H17 | Section share chips | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |

### 2.9 admin-dashboard

| ID | Item | Where in code | Reached from | Desk | Phone | Issues | Notes |
|---|---|---|---|---|---|---|---|
| P-AD01 | admin-dashboard: LoginScreen | `packages/admin-dashboard/src` |  | PENDING | PENDING |  |  |
| P-AD02 | admin-dashboard: TokenUsage | `packages/admin-dashboard/src` |  | PENDING | PENDING |  |  |
| P-AD03 | admin-dashboard: FoundersPortal | `packages/admin-dashboard/src` |  | PENDING | PENDING |  |  |
| P-AD04 | admin-dashboard: EmailManager (Inbox & Messaging) | `packages/admin-dashboard/src` |  | PENDING | PENDING |  |  |
| P-AD05 | admin-dashboard: GoogleHub | `packages/admin-dashboard/src` |  | PENDING | PENDING |  |  |
| P-AD06 | admin-dashboard: DDEXTracker | `packages/admin-dashboard/src` |  | PENDING | PENDING |  |  |
| P-AD07 | admin-dashboard: NexusMonitor | `packages/admin-dashboard/src` |  | PENDING | PENDING |  |  |
| P-AD08 | admin-dashboard: WaitlistPanel | `packages/admin-dashboard/src` |  | PENDING | PENDING |  |  |
| P-AD09 | admin-dashboard: ProspectsPanel | `packages/admin-dashboard/src` |  | PENDING | PENDING |  |  |
| P-AD10 | admin-dashboard: AIProviderMonitor | `packages/admin-dashboard/src` |  | PENDING | PENDING |  |  |
| P-AD11 | admin-dashboard: AccessLog | `packages/admin-dashboard/src` |  | PENDING | PENDING |  |  |

### 2.10 Desktop (Electron) shell

| ID | Item | Where in code | Reached from | Desk | Phone | Issues | Notes |
|---|---|---|---|---|---|---|---|
| P-EL1 | Electron shell: main window, tray menu, app menu, rights-copilot window, web-extraction window | `packages/main/src/main.ts, menu.ts` |  | PENDING | PENDING |  |  |

### 2.11 mobile/

| ID | Item | Where in code | Reached from | Desk | Phone | Issues | Notes |
|---|---|---|---|---|---|---|---|
| P-MO1 | mobile/ Expo app (App.tsx scaffold: sign-in state + "Critical Paths to Scaffold" list) | `mobile/App.tsx` |  | PENDING | PENDING |  |  |

### 2.13 Backend inventory (reference for Step 3; not inspected through the UI)

Source: `packages/firebase/src` (277 exported functions) and `packages/firebase/firestore.rules` (287 top-level collections plus user subcollections). Trigger key: C callable, S scheduled, R HTTP request, D Firestore trigger, O Storage trigger, T task queue. A trailing `*` on a callable means no caller was found in renderer, landing, admin-dashboard, desktop main or mobile sources (static check; each is an inferred gap until confirmed in the live app).

- **analytics** (8): aggregateUserDashboardStats(C), analyticsExchangeToken(C), analyticsFinalizeInstagramConnection(C), analyticsGetConnectionStatus(C), analyticsRefreshToken(C), analyticsRevokeToken(C), auditInstagramConnectionCallable(C), instagramAnalyticsProxy(C)
- **assets** (1): auditReleaseArtworkForDelivery(C)
- **daemons** (1): retentionDaemon(S)
- **devops** (6): cleanupExpiredVideoTemps(S), cleanupOrphanedVideos(S), flagVideosForArchival(S), purgeStaleDatabaseTelemetry(S), scheduledFirestoreColdlineExport(S), trackStorageQuotas(S)
- **distribution** (3): pollDeliveryStatus(S), processAudioIngestion(C), processDDEXAck(O)
- **email** (4): emailExchangeToken(C), emailRefreshToken(C), emailRevokeToken(C), sendEmail(C)
- **foundingArtist** (6): acceptFoundingArtistInvitation(C), inviteNextFoundingArtist(C), joinFoundingArtistWaitlist(C), queueFoundingArtistMilestoneUpdate(C), sendFoundingArtistInvitation(D), sendFoundingArtistMilestoneCampaign(D)
- **functions/agent** (10): agentLoopCron(S), batchEmbedText(C), createWorkflowExecution(C), getCapabilitySnapshot(C), ingestBugExecutionGraph(D), ingestExecutionIntelligence(D), manageSemanticMemory(C), manageWorkflowExecution(C), reportBugFn(C), workflowOrchestrator(D)
- **functions/analytics** (2): batchEventsScheduled(S), streamEventOnCreate(D)
- **functions/api** (3): getProfile(R), health(R), sdkApi(R)
- **functions/audit** (3): catalogAdminSweep(S), onAnalysisReceiptComplete(D), onMasterUploaded(O)
- **functions/auth** (4): createHandoffCode(R), mintElectronAppCheckToken(C), provisionVerifiedFreeEntitlement(C*), redeemHandoffCode(R)
- **functions/billing** (8): completeBoardroomAgentStreamDispatch(C), enforceOperationCost(C), expireStaleOperationCostReservations(S), getOperationCostHistory(C), getOperationCostStatus(C), planBoardroomAgentStreamDispatch(C), voidAgentStreamCostReservation(C), voidVideoCostReservation(C)
- **functions/catalog** (2): catalogSemanticApi(R), setCatalogVisibility(C)
- **functions/creative** (9): analyzeCampaignAudio(C), cancelVideoJob(C), evaluateVideoAdCut(C), generateAudioV3(C), generateImageV3(C), generateOmniRemixV3(C), generateVideoV3(C), getMediaDuration(C), videoJobFirestoreOrchestrator(D)
- **functions/distribution** (6): assignDistributionIdentifier(C), createSftpIngestionRecord(C), recordDistributionAuditEvent(C), recordDistributionIdentifier(C), requestDistributionTakedown(C), updateSftpIngestionRecord(C)
- **functions/encounters** (1): processEncounterPipeline(D)
- **functions/events** (2): relayDomainEvent(D), sweepDomainEventDeliveries(S)
- **functions/finance** (12): approvePayoutBatch(C), calculateRoyaltyAllocations(C), getReleaseBudgetActuals(C), ingestEarningsReport(C*), onPayoutStageRequestCreated(D), parseAndIngestRoyaltyReport(C), requestTaxFormUpload(C), saveBudgetPlan(C), savePayoutSchedule(C), setRecoupmentBalance(C), stageMonthlyPayouts(S), submitTaxForm(R)
- **functions/intelligence** (1): typesafeJudge(C)
- **functions/knowledge** (5): createKnowledgeUpload(C), deleteKnowledgeDocument(C), finalizeKnowledgeUpload(C), indexKnowledgeDocumentWorker(T), queryKnowledgeBase(C)
- **functions/marketing** (2): executeUnifiedCampaignDirective(C), ingestUnifiedAttributionEvent(C)
- **functions/music** (4): declareCanonicalRightsClaim(C), getCanonicalClaimsInbox(C), getCanonicalMusicCatalogIntelligence(C), respondToCanonicalRightsClaim(C)
- **functions/persona** (1): recordPersonaResponseMeasurement(C)
- **functions/print** (2): enqueuePrintJob(C*), preparePrintHandoff(C)
- **functions/remote** (8): claimStudioCommand(C), completeStudioCommand(C), issueStudioExecutorLease(C), notifyMobileVisualResult(D), publishStudioPresence(C), publishStudioResponse(C), purgeRelayRecords(S), releaseStudioPresence(C)
- **functions/rights** (4): projectRightsFiling(D), queueRightsRegistration(C), reconcileRightsSessionsScheduled(S), rightsRegistration(C)
- **functions/security** (11): claimComputerApproval(C*), completeComputerApproval(C), denyComputerApproval(C), getOrganizationAccessMatrix(C), listErrorReports(C), logAuditEvent(C), persistFraudAlert(C), recordInstrumentUsage(C), registerAiContextCache(C), updateErrorReportStatus(C), updateOrganizationMemberAccess(C)
- **functions/social-connections** (1): getSocialConnectionStatus(C*)
- **functions/social-stats-sync** (1): syncPlatformStats(C)
- **functions/storage** (1): fetchStorageAssetForCanvas(C)
- **functions/trash** (2): createPurgeIntent(C), purgeTrashItems(C)
- **functions/video** (15): alignSessionMaster(C*), approveSessionEditPlan(C*), cancelVideoSession(C), claimVideoRenderJob(C), cleanupExpiredVideoSessions(S), completeVideoRenderJob(C), createVideoSession(C), dispatchCloudVideoRender(D), finalizeVideoSessionUpload(O), generateSessionEditPlan(C*), getVideoRenderReceipt(C), queueCloudVideoRender(C), reclaimStuckVideoJobs(S), retrySessionProxyJob(C*), settleVideoSessionCost(D)
- **functions/webhooks** (3): createWebhook(R), processWebhookQueue(S), sendWebhookOnEvent(D)
- **index** (29): configureCircuitBreaker(C), configureLogicalSharding(C), configureSentryCrashReporting(C), configureWebSocketKeepalive(C), enrichFanData(C), executeBigQueryQuery(C), executeVideoJob(D), exportUserData(C*), generateContentStream(R), getBigQueryTableSchema(C), getGKEClusterStatus(C), healthCheck(R), healthCheckWest1(R), inngestApi(R), listBigQueryDatasets(C), listGCEInstances(C), listGKEClusters(C), provisionQASandbox(C), ragProxy(R), renderVideo(C), requestAccountDeletion(C), restartGCEInstance(C), runChaosMeshTests(C), runContentionTest(C), scaleGKENodePool(C), scrubOrphanedMedia(C), triggerLongFormVideoJob(C), triggerVideoJob(C), triggerWatchdogRecovery(C)
- **legal** (18): analyzeContract(C*), createSplitSheetAgreementCallable(C*), exportSplitSheet(C), getAgreementForSigningCallable(C*), getCollaboratorViewCallable(C*), pandadocCreateDocument(C), pandadocGetDocumentStatus(C), pandadocGetSigningLink(C), pandadocListTemplates(C), pandadocSendDocument(C), pandadocWebhook(R), requestAgreementSignaturesCallable(C*), requestMechanicalLicense(C), searchSongfile(C), sendForDigitalSignature(C), signAgreementCallable(C*), verifyMechanicalLicense(C), voidAgreementCallable(C*)
- **lib** (7): checkLogistics(C), computeDistanceMatrix(C), createInfluencerBounty(C), dispatchSocialPost(C), executeCampaign(C), findPlaces(C), generateItinerary(C)
- **marketing** (19): createAd(C), createAdCampaign(C), createAdSet(C), createPreSaveCampaign(C), deployEmailCampaign(C), flushConversionEvents(S), getAdInsights(C), getEmailCampaignStats(C), getPreSaveCampaign(C), getSMSDeliveryStatus(C), getSocialPostInsights(C), listPreSaveCampaigns(C), marketingGetCampaignMetrics(C), pauseAdCampaign(C), presaveRegister(C), sendSMSBlast(C), shopifyWebhook(R), smartLinkRedirect(R), syncEmailList(C)
- **marketplace** (2): createMarketplaceCheckout(C), getStemDownloadUrl(C)
- **mcp** (1): mcpEndpoint(R)
- **orchestration** (2): onAgentTaskUpdate(D), pulseTick(S)
- **passport** (1): sendPassportReportEmail(D)
- **pod** (9): pod_createOrderCheckout(C*), pod_printfulCalculatePrice(C*), pod_printfulCancelOrder(C*), pod_printfulCreateOrder(C*), pod_printfulGenerateMockup(C*), pod_printfulGetOrder(C*), pod_printfulGetProduct(C*), pod_printfulGetProducts(C*), pod_printfulGetShippingRates(C*)
- **publishing** (2): onIswcAssigned(D), processISWCMapping(D)
- **relay** (1): processRelayCommand(D)
- **releases** (1): generateReleaseDownloadUrl(C)
- **share** (1): shareMeta(R)
- **social** (5): deliverScheduledPosts(S), getInstagramMediaCommentsCallable(C), instagramWebhook(R), replyInstagramCommentCallable(C), sendInstagramMessageCallable(C)
- **streaming** (2): agentStreamHealth(R), agentStreamResponse(R)
- **stripe** (9): createStripeConnectAccount(C), createStripePaymentLinks(C), createTransfer(C*), handleEscrowWebhook(R), initiateSplitEscrow(C), releaseEscrow(C), requestTaxForms(C), signEscrow(C), stripeWebhook(R)
- **subscription** (14): activateFounderPass(C*), cancelSubscription(C), createCheckoutSession(C), createFoundingOwnerCheckout(C*), createMicroTransaction(C), createOneTimeCheckout(C), deductCredits(C), generateInvoice(C), getCustomerPortal(C), getSubscription(C), getUsageStats(C), resumeSubscription(C), trackUsage(C), updateWalletSettings(C)
- **timeline** (2): onMilestoneScheduled(D), pollTimelineMilestones(S)

**Top-level Firestore collections:** _deletion_requests, _health_check, accessAudit, accessPolicies, acknowledgments, agentAuditTrails, agentLoopExecutions, agent_audit, agent_dispatch_queue, agent_notes, agent_queue, agent_tasks, agent_traces, agreementSigningLinks, ai_context_cache, alwaysOnMemories, analytics, analyticsTokens, analyzed_tracks, aop, api_inventory, artists, assetRights, assets, audio_analysis_receipts, audio_assets, auditLogs, audit_logs, blocks, bountyLinks, brandKit, browserHistory, businessActivityEvents, businessCostLines, campaign_metrics, campaigns, canvasDocs, canvas_states, canvases, career_events, career_memory_archive, career_timeline, carts, clearance_docs, commands, composition_drafts, computerSessions, concept_art, consolidationInsights, contacts, content_rules, contract_analyses, contract_snippets, contracts, conversionEventOutbox, costLedger, coverLicenses, creative_jobs, creative_sessions, credit_transactions, crisis_responses, cwrDrafts, databases, ddexReleases, decisions, deployments, design_versions, designs, desktopAssetFolders, directives, distribution_audit, distribution_takedowns, distribution_tasks, dsr_processed_reports, dunning_notifications, earnings, earnings_reports, edges, emailAccounts, email_pitches, encounters, entitlementAudit, entitlements, entryCommands, epk_portals, errorReports, evidence, evidencePackets, expenses, fanPurchases, fcm_tokens, feature_requests, fieldContacts, file_nodes, filings, finance_reversal_failures, fineTuningDataset, founderFunnelEvents, founder_fulfillment_queue, founder_github_commit_queue, founders, founders_meta, foundingArtistCampaigns, foundingArtistCommunications, foundingArtistEmailIndex, foundingArtistEvents, foundingArtistWaitlist, foundingArtistWaitlistMeta, fraud_alerts, generated_images, generated_videos, google_search_history, graphExecutions, harnessRuns, history, identityProtectionProfiles, incidents, influencerBounties, ingestionEvents, insights, instrument_usage_events, instrument_usage_rate_limits, instrument_usage_stats, isrc_pool, isrc_registry, iswc_works, items, knowledge, knowledge_base, knowledge_chunks, knowledge_history, knowledge_indexing_jobs, knowledge_query_receipts, knowledge_tombstones, knowledge_wiki, label_deals, leads, ledger, legal_agreements, legal_audit_ledger, legal_templates, license_requests, licenses, licensingDeals, licensing_clearances, likeness, limitedDrops, manufacture_requests, marketingAdWrites, marketingAgentLogs, marketplace_drops, marketplace_stem_manifests, master_verifications, mcpRenderJobs, mechanical_license_checks, mechanical_licenses, memories, memoryInbox, merch_config, merchandise, merchandiseMockups, merchandise_catalog, merchandise_inventory, migrationBackups, mockup_generations, neural_cortex, notification_tokens, notifications, organization_invites, organizations, payment_disputes, payoutBatches, payoutJobs, payouts, platformStats, pod_orders, posts, presaveCampaigns, presence, press_releases, print_jobs, proSubmissionDrafts, proactive_tasks, products, projects, promoter_pitches, proprietaryIngestionReleases, prospect_assessments, public_catalog, public_profiles, publicist_campaigns, publicist_contacts, publishingCatalog, publishing_registrations, purchases, purgeIntents, ragChunks, ragDocuments, ragQueries, ragReceipts, recoupment_adjustments, recoupment_balances, registrations, releaseHarnessRuns, releases, replicaIncidents, revenue, rightsAssets, rightsCases, rightsCwrBatches, rightsFilings, rightsPortalConsents, rightsSessions, rightsSocietyOutcomes, rights_filings, roster, royalty_report_claims, sample_platforms, sample_requests, scheduledPosts, scheduled_posts, screenwriterDrafts, seller_stats, serverSocialConnectionIntents, session_transcripts, sessions, settings, sftp_ingestions, signals, smartLinks, smart_contracts, socialChannelRegistry, socialInbox, socialTokens, socialWebhookEvents, social_activity, social_follows, social_stats, split_escrows, split_sheets, splits, stats, storyboards, stripe_webhook_deliveries, studioExecutors, styleMemory, subscriptions, syncBriefs, takedownCases, takedown_requests, tasks, taxFormRequests, tax_collaborators, tax_profiles, teamEntryCommands, timelines, tool_approvals, tour_emergency_contacts, tour_itineraries, tour_rider_items, tour_vehicles, tracks, transactions, trashItems, upc_pool, upc_registry, usage, user_credits, user_preferences, user_rate_limits, user_usage_stats, users, versions, videoJobs, videoProjects, videoSessionDependencies, videoSessionUploadGrants, videoSessions, video_releases, vinyl_campaigns, visualVerifications, waitlist, wallet, wallet_events, workflowExecutions, workflows, workspace

**Collections in the rules with no client reference (65; many are server-only by design):** _deletion_requests, accessAudit, accessPolicies, agreementSigningLinks, career_events, career_timeline, carts, conversionEventOutbox, costLedger, cwrDrafts, distribution_audit, distribution_takedowns, dunning_notifications, entitlementAudit, entitlements, finance_reversal_failures, founder_fulfillment_queue, founder_github_commit_queue, foundingArtistCampaigns, foundingArtistCommunications, foundingArtistEmailIndex, foundingArtistWaitlistMeta, fraud_alerts, incidents, instrument_usage_events, instrument_usage_rate_limits, isrc_pool, knowledge_chunks, knowledge_indexing_jobs, knowledge_query_receipts, knowledge_tombstones, leads, marketingAdWrites, master_verifications, mcpRenderJobs, notification_tokens, payment_disputes, payoutJobs, platformStats, presaveCampaigns, public_catalog, purgeIntents, ragChunks, ragQueries, ragReceipts, recoupment_adjustments, rightsAssets, rightsSessions, royalty_report_claims, seller_stats, serverSocialConnectionIntents, sftp_ingestions, smartLinks, socialChannelRegistry, socialInbox, socialWebhookEvents, social_activity, stripe_webhook_deliveries, studioExecutors, takedown_requests, taxFormRequests, user_credits, videoSessionDependencies, videoSessionUploadGrants, wallet_events

## 3. Feature map

Not written yet (Step 3).

## 4. Fix order

Not written yet.

