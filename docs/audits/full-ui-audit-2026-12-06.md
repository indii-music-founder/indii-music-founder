# Full UI and functional audit: indii.music, 2026-12-06

**Run status:** STOPPED PARTWAY (2026-12-06, evening). Step 1 (inventory) and Step 3 (feature map and gaps) are done as far as code reading allows; Step 2 (live inspection) is done for the landing site at desktop and phone width and for 11 signed-in modules at desktop width (first screens only). The next session resumes at the first PENDING row in section 2, after signing in again (see "Where this run stopped" below). Issue entries are ISSUE-1798 to ISSUE-1827 in `.agent/test_ledger/OPEN_ISSUES_V4.md`, numbered from the local copy of origin/main and to be re-checked when merged.

This run finds and records. It fixes nothing and changes no app code. Every issue and every gap is an entry in `.agent/test_ledger/OPEN_ISSUES_V4.md`; this file only holds the header, the coverage ledger, the feature map and the fix order.

## 1. Header

| Field | Value |
|---|---|
| Date | 2026-12-06 (America/Detroit evening) |
| Code base read for Step 1 and Step 3 | `origin/main` at `6a7f3542f` ("docs(ledger): close ISSUE-1753 ... (#1120)"), the last fetched state of the Entire remote. The Entire remote helper is not installed in the sandbox that runs git, so a fresh fetch was not possible; re-check against live `origin/main` before publishing. |
| Branches | Two branches, both from `origin/main` 66adde3db (the ledger moved to ISSUE-1797 while this run was under way): `claude/ui-audit-2026-12-06-ledger` (ledger entries ISSUE-1798 to ISSUE-1827 and the run-history entry) and `claude/ui-audit-2026-12-06-report` (this file). Either can merge first; the entries live only on the ledger branch. An earlier local branch `claude/full-ui-audit-2026-12-06` holds only the first draft of this file and can be deleted. GitHub is managed by Antigravity, so nothing was pushed. |
| Landing site | https://indii.music |
| Studio | https://app.indii.music (each module opens at `/<module id>`) |
| Browser | Claude desktop app built-in browser pane (persistent profile) |
| Accounts used and how they were created | The founder account already signed in to the browser pane (not created by this run). Used for Home, Marketing, Workflow Lab, Knowledge Base, Meeting Rooms, Road, Booking Agent, Creative Director, Legal, Publishing and Finance. No new account was created through the UI: that needs an email link or code, and the pane's sign-in card could not open because the computer was locked. The session then ended on its own (ISSUE-1807); all later work was signed out. |
| Plan the product shows | Not recorded: Settings and billing were not reached. The landing page shows Free $0, Start $22, Build $55, Scale $110 and a $2,500 Founding Owner License; it says checkout remains closed. |
| What stayed blocked | Signed-in screens after Finance (Distribution, Licensing, Merch, Registration, Security, Settings, Founders, the seven Cmd+K-only modules, hidden modules, overlays, shell surfaces, Cmd+K itself); first-run and empty states of a new account; every payment, send, publish, submit and delete action (not exercised by design); microphone capture on /record; Google sign-in on /login-bridge; email-sending forms (reset, invitation, waitlist). Phone width in the studio: app.indii.music sends phone user agents to the Controller. |
| Packages inspected live | landing: yes. renderer (studio): partly. admin-dashboard: BLOCKED (sign-in not reached). Electron shell: UNAVAILABLE (no build to open). `mobile/`: UNAVAILABLE (scaffold only). |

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


### Where this run stopped

- Last signed-in screen read: Finance Overview. Studio session ended on the next page load (ISSUE-1807).
- Next: ask the user to unlock the computer, then call `browser_form_request` on https://app.indii.music, let the user sign in, and continue with the first PENDING row (Distribution), then the rest of section 2.
- Method limits: screenshots are viewed in the pane only (it cannot save image files), so entries cite repro steps; the sandbox git cannot fetch or push the Entire remote; GitHub is now managed by Antigravity, so this run only commits locally.


## 2. Coverage ledger

Status key: PASS, FAIL, BLOCKED, UNAVAILABLE, plus two labels added for honesty: PARTIAL (screen loaded and read, but not every control was followed through) and PENDING (not yet inspected). A FAIL row has at least one ISSUE number in the Issues column. Desk = desktop width, Phone = phone width (on app.indii.music a phone user agent lands on the /mobile-remote Controller, see header). "Issues" are ISSUE numbers in `.agent/test_ledger/OPEN_ISSUES_V4.md`.

Totals across both widths: FAIL 19, PENDING 800, PARTIAL 29, BLOCKED 1, PASS 10, UNAVAILABLE 1. Ledger rows: 430.

### 2.1 Studio modules (46 ids in MODULE_IDS)

| ID | Item | Where in code | Reached from | Desk | Phone | Issues | Notes |
|---|---|---|---|---|---|---|---|
| M-dashboard | Home (/dashboard) | `modules/dashboard/Dashboard` | Sidebar > Return to HQ; Cmd+K (Tools) | FAIL | PENDING | ISSUE-1798, ISSUE-1640, ISSUE-1799, ISSUE-1800, ISSUE-1801 | Prod 1440px founder session. Loaded; Add Widget opened/closed; Plan Release Timeline followed. Other widgets, Edit, quick actions not exercised. |
| M-creative | Creative Director (/creative) | `modules/creative/CreativeStudio` | Sidebar > Manager's Office; Cmd+K (Manager's Office) | PARTIAL | PENDING | ISSUE-1819 | First screen read; no generation run (credits). |
| M-legal | Legal Department (/legal) | `modules/legal/LegalDashboard` | Sidebar > Departments; Cmd+K (Departments) | FAIL | PENDING | ISSUE-1804, ISSUE-1556 | My Contracts tab and template list read; other tabs not followed. |
| M-marketing | Marketing Department (/marketing) | `modules/marketing/MarketingDashboard` | Sidebar > Departments; Cmd+K (Departments) | PARTIAL | PENDING |  | First screen (Campaign Dashboard, 8 campaigns) read; tabs Departments/Brand/Publicist/Social/CRM/Analytics and left rail not yet followed. |
| M-workflow | Workflow Builder (/workflow) | `modules/workflow/WorkflowLab` | Sidebar > Intelligence & Automations; Cmd+K (Intelligence & Automations) | FAIL | PENDING | ISSUE-1803 | Canvas, toolbar and Templates list render; no run/save exercised. |
| M-knowledge | Knowledge Base (/knowledge) | `modules/knowledge/KnowledgeBase` | Sidebar > Intelligence & Automations; Cmd+K (Intelligence & Automations) | FAIL | PENDING | ISSUE-1802 | Documents tab only; Notes tab and Ask your documents not followed. |
| M-road | Road/tour (/road) | `modules/touring/RoadManager` | Sidebar > Manager's Office; Cmd+K (Manager's Office) | PARTIAL | PENDING |  | Plan tab with saved draft route; other tabs not followed. |
| M-social | Social Media Department (/social) | `modules/social/SocialDashboard` | hidden: folded into Marketing Department | PENDING | PENDING | ISSUE-1821 | URL render check pending. |
| M-brand | Brand Manager (/brand) | `modules/marketing/components/BrandManager` | hidden: folded into Marketing Department | PENDING | PENDING | ISSUE-1821 | URL render check pending. |
| M-campaign | Campaign Manager (/campaign) | `modules/marketing/components/CampaignDashboard` | hidden: duplicate of Marketing Department | PENDING | PENDING | ISSUE-1821 | URL render check pending. |
| M-publicist | Publicist (/publicist) | `modules/publicist/PublicistDashboard` | hidden: folded into Marketing Department | PENDING | PENDING | ISSUE-1821 | URL render check pending. |
| M-publishing | Publishing Department (/publishing) | `modules/publishing/PublishingDashboard` | Sidebar > Departments; Cmd+K (Departments) | FAIL | PENDING | ISSUE-1805 | Catalog tab with 1 release; New Release/Import DSR not opened. |
| M-finance | Finance Department (/finance) | `modules/finance/FinanceDashboard` | Sidebar > Departments; Cmd+K (Departments) | PARTIAL | PENDING |  | Overview first screen read ($0 revenue, expenses); other tab groups not followed. |
| M-licensing | Licensing Department (/licensing) | `modules/licensing/LicensingDashboard` | Sidebar > Departments; Cmd+K (Departments) | PENDING | PENDING | ISSUE-1807 | Session ended before the page could be read. |
| M-onboarding | Onboarding (/onboarding) | `modules/onboarding/pages/OnboardingPage` | hidden: onboarding flow | PENDING | PENDING |  | components: components/BrandKitPreview, components/GenerativeUIComponents, components/ProfileProgressPanel, components/StepStepper, components/WhiteGloveIngestionHub, pages/OnboardingPage |
| M-select-org | Select Organization (/select-org) | `modules/select-org/SelectOrg` | hidden: organization selection flow | PENDING | PENDING |  | components: SelectOrg |
| M-agent | Booking Agent (/agent) | `modules/agent/components/AgentDashboard` | Sidebar > Manager's Office; Cmd+K (Manager's Office) | FAIL | PENDING | ISSUE-1806 | The Scout tab only; Deploy Scout not run. |
| M-distribution | Distribution Department (/distribution) | `modules/distribution/DistributionDashboard` | Sidebar > Departments; Cmd+K (Departments) | PENDING | PENDING | ISSUE-1807 | Session ended before the page could be read. |
| M-files | Files (/files) | `modules/files/FileDashboard` | Cmd+K (Tools) | PENDING | PENDING | ISSUE-1820 | Not yet seen live. |
| M-merch | Art & Merch Dept (/merch) | `modules/merchandise/MerchStudio` | Sidebar > Departments; Cmd+K (Departments) | PENDING | PENDING | ISSUE-1407 | Not yet seen live (session ended). |
| M-marketplace | Marketplace (/marketplace) | `modules/marketplace` | Cmd+K (Tools) | PENDING | PENDING | ISSUE-1820 | Not yet seen live. |
| M-observability | Observability (/observability) | `modules/observability/ObservabilityDashboard` | hidden: internal ops dashboard | PENDING | PENDING |  | components: AdminLockScreen, ObservabilityDashboard, components/CircuitBreakerPanel, components/HealthPanel, components/MetricsDashboard, components/SchedulerStatusPanel |
| M-history | History & Vault (/history) | `modules/history/HistoryDashboard` | Cmd+K (Tools) | PENDING | PENDING | ISSUE-1820 | Not yet seen live. |
| M-notes | Notes (/notes) | `modules/notes/NotesModule` | Sidebar > Quick Notes (cmd+J, opens drawer); hidden: folded into Knowledge Base | PENDING | PENDING | ISSUE-1821 | URL render check pending. |
| M-debug | Debug (/debug) | `modules/debug/MultimodalGauntlet` | Cmd+K (Tools) | PENDING | PENDING | ISSUE-1820 | Not yet seen live. Shown in Cmd+K to every user per code. |
| M-investor | Investor (/investor) | `modules/investor/InvestorPortal` | hidden: investor deep link | PENDING | PENDING |  | components: InvestorPortal |
| M-capture | Capture (/capture) | `modules/capture/GhostCapture` | hidden: standalone capture deep link | PENDING | PENDING |  | components: GhostCapture, QuickCapture, components/CaptureButtons, components/CapturePreview, components/ContactFormFields |
| M-memory | Memory (/memory) | `modules/memory/MemoryDashboard` | hidden: folded into Knowledge Base (dev) | PENDING | PENDING | ISSUE-1821 | URL render check pending. |
| M-settings | Settings (/settings) | `modules/settings/SettingsPanel` | Sidebar > Settings (cmd+,); Cmd+K (Tools) | PENDING | PENDING |  | components: SettingsPanel, components/AuditLogDashboard, components/DownloadHub, components/FounderBadge, components/SonicBridgePanel, settings-panel/AppearanceSection, settings-panel/AutomationSection, settings-panel/ConnectionsSection, settings-panel/DesktopSection, settings-panel/MasterPlaybookSection, settings-panel/NotificationsSection, settings-panel/PersonaFadersSection, settings-panel/PrivacySection, settings-panel/ProfileSection, settings-panel/RemoteSection, settings-panel/SecuritySection, settings-panel/SettingsShared, settings-panel/WalletSection |
| M-mobile-remote | Mobile Remote (/mobile-remote) | `modules/mobile-remote/MobileRemote` | hidden: phone remote shell (/remote) | PENDING | PENDING |  | components: MobileRemote, MobileRemoteProviders, components/AgentChat, components/ApprovalQueue, components/CommandPad, components/EncounterFeedView, components/GenerationMonitor, components/IpadSurfacePrompt, components/JevRemoteHintBar, components/QuickCaptureView, components/RelayFeedAlert, components/SettingsView, components/StatusDashboard, components/StreamView, components/StudioWorkView, components/TransportBar, components/VoiceTextViewingStage |
| M-analytics | Analytics (/analytics) | `modules/analytics/GrowthIntelligenceDashboard` | hidden: folded into Marketing Department | PENDING | PENDING | ISSUE-1821 | URL render check pending. |
| M-desktop | Desktop (/desktop) | `modules/desktop/DesktopDashboard` | hidden: desktop shell | PENDING | PENDING |  | components: DesktopDashboard, components/DesktopWidget, components/SettingCard |
| M-founders-checkout | Back the Vision (/founders-checkout) | `modules/founders/FoundersCheckout` | Sidebar > Back the Vision; hidden: dedicated founders CTA | BLOCKED | PENDING | ISSUE-1424 | Never exercised: payment. Not yet seen live. |
| M-founders-portal | Founder Portal (/founders-portal) | `modules/founders/FoundersPortal` | hidden: post-checkout deep link | PENDING | PENDING |  | components: FoundersCheckout, FoundersPortal, FoundersRecognition |
| M-sign | Sign Split Sheet (/sign) | `modules/legal/signing/AgreementSigningPage` | hidden: single-use signing link (/sign#t=…) | PENDING | PENDING |  | components: LegalDashboard, collaborations/CollaborationsPage, components/ClaimsInboxTab, components/ContractLoadError, components/CreatorProtectionCenter, components/DMCANoticeGenerator, components/MyContracts, pages/LegalPages, signing/AgreementSigningPage |
| M-collaborations | Your Split Sheets (/collaborations) | `modules/legal/collaborations/CollaborationsPage` | hidden: collaborator page, reached after signing (/collaborations) | PENDING | PENDING |  | components: LegalDashboard, collaborations/CollaborationsPage, components/ClaimsInboxTab, components/ContractLoadError, components/CreatorProtectionCenter, components/DMCANoticeGenerator, components/MyContracts, pages/LegalPages, signing/AgreementSigningPage |
| M-founders-recognition | Founders (/founders-recognition) | `modules/founders/FoundersRecognition` | Sidebar > Founders; Cmd+K (Founders) | PENDING | PENDING |  | components: FoundersCheckout, FoundersPortal, FoundersRecognition |
| M-video-popout | Video Popout (/video-popout) | `modules/creative/video/editor/VideoPopout` | hidden: video popout window | PENDING | PENDING |  | components: CreativeStudio, components/AgentCapabilityRegistry, components/AnnotationPalette, components/AutonomousLab, components/BrandCompliancePanel, components/BrandPromptAdditivesMenu, components/CandidateReview, components/CandidatesCarousel, components/CanvasActionRail, components/CanvasEditor/AdjustPanel, components/CanvasEditor/CanvasEditor, components/CanvasEditor/CutoutPanel, components/CanvasEditor/ExportBar, components/CanvasEditor/LayerList, components/CanvasEditor/PicturePanel, components/CanvasEditor/SavedArtworkPanel, components/CanvasEditor/TextPanel, components/CanvasEditorPortal, components/CanvasHeader, components/CanvasModePicker, components/CanvasToolbar, components/CanvasViewport, components/CharacterLibrary, components/CreativeCanvas, components/CreativeClipboard, components/CreativeGallery, components/CreativeJourney, components/CreativeNavbar, components/CreativeVideoPlayer, components/DirectGenerationTab, components/EditDefinitionsPanel, components/EndFrameSelector, components/ImageSubMenu, components/InfiniteCanvas, components/InfiniteCanvasHUD, components/IngredientDropZone, components/IntelligencePromptBuilder, components/LayersPanel, components/LikenessFusionPanel, components/PhotoSourcePanel, components/PlpBatchStatus, components/SequenceTimeline, components/ShowroomUI, components/StudioSettingsPanel, components/veo/IntelligencePromptInput, components/veo/VeoSettingsPanel, components/veo/VideoGenerationProgress, components/whisk/WhiskDropZone, components/whisk/WhiskPresetStyles, video/OmniWorkflow, video/VideoWorkflow, video/components/BlenderVideoPanel, video/components/BriefingStep, video/components/DailiesStrip, video/components/DailyItem, video/components/IdeaStep, video/components/ReviewStep, video/components/SessionIngestionPanel, video/components/SongIntakeQuestionnaire, video/components/StoryboardTimeline, video/components/VideoJsPlayer, video/components/VideoStage, video/components/ZoomableTimeline, video/editor/VideoEditor, video/editor/VideoPopout, video/editor/components/AudioWaveform, video/editor/components/EditorAssetLibrary, video/editor/components/GeneratedScenesImport, video/editor/components/NLETrackScrubCanvas, video/editor/components/Playhead, video/editor/components/SocialClipPanel, video/editor/components/TimeRuler, video/editor/components/TimelineClip, video/editor/components/TimelineTimecode, video/editor/components/TimelineTrack, video/editor/components/TrackList, video/editor/components/TreatmentPicker, video/editor/components/VideoChunkSlicerCard, video/editor/components/VideoEditorSidebar, video/editor/components/VideoPreview, video/editor/components/VideoPropertiesPanel, video/editor/components/VideoPropertyInputs, video/editor/components/VideoPropertySections, video/editor/components/VideoTimeline |
| M-registration | Registration Center (/registration) | `modules/registration/RegistrationCenter` | Sidebar > Departments; Cmd+K (Departments) | PENDING | PENDING |  | components: RegistrationCenter, components/CanonicalCatalogIntelligenceSummary, components/CatalogRail, components/CatalogVisibilityPanel, components/FounderReadinessPanel, components/HostedRightsViewport, components/OrgStatusCard, components/RegistrationAutonomousRail, components/RegistrationForm, components/RightsFilingWorkspace, components/SocietyDeliveryPanel, components/SocietyRegistrationWorkspace, components/SocietyTransportAdmin |
| M-security | Security Agent (/security) | `modules/security/SecurityDashboard` | Sidebar > Departments; Cmd+K (Departments) | PENDING | PENDING |  | components: AccessControlPane, AgentEncryptionPane, ApiCredentialsPane, SecurityDashboard, VisualVerificationsPane |
| M-devops | DevOps (/devops) | `modules/devops/DevopsDashboard` | hidden: internal ops dashboard | PENDING | PENDING |  | components: DevopsDashboard, components/ErrorReportsPanel |
| M-screenwriter | Screenwriter (/screenwriter) | `modules/screenwriter/ScreenwriterDashboard` | Cmd+K (Tools) | PENDING | PENDING | ISSUE-1820 | Not yet seen live. |
| M-crm | CRM (/crm) | `modules/crm/CRMDashboard` | hidden: folded into Marketing Department | PENDING | PENDING | ISSUE-1821 | URL render check pending. |
| M-raw-converter | RAW Converter (/raw-converter) | `modules/raw-converter/RawConverterModule` | Cmd+K (Tools) | PENDING | PENDING | ISSUE-1820 | Not yet seen live. |
| M-project-canvas | Project Canvas (/project-canvas) | `modules/project-canvas/ProjectCanvas` | Cmd+K (Tools) | PENDING | PENDING | ISSUE-1820 | Not yet seen live. |
| M-meeting-rooms | Meeting Rooms (/meeting-rooms) | `modules/meeting-rooms/MeetingRoomsModule` | Sidebar > Intelligence & Automations; Cmd+K (Intelligence & Automations) | PARTIAL | PENDING |  | Empty state reads well; New Room modal not opened. |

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
| R-1 | /privacy and /legal/privacy - Public Privacy Policy page | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PARTIAL | ISSUE-1813 | Studio-host /privacy at phone UA: has wordmark + Sign in; dates differ from landing /privacy. |
| R-2 | /terms and /legal/terms - Public Terms of Service page | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PENDING |  |  |
| R-3 | /tax-form-upload - Tax form upload page (public) | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PARTIAL |  | Without a token: "Invalid Link" card (clear message). Valid token flow not exercised. |
| R-4 | /presave/:campaignId - Pre-save landing page (public) | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PENDING |  |  |
| R-5 | /auth/instagram/callback - Instagram OAuth callback | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PENDING |  |  |
| R-6 | /auth/spotify/callback - Spotify OAuth callback | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PENDING |  |  |
| R-7 | /auth/tiktok/callback - TikTok OAuth callback | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PENDING |  |  |
| R-8 | /mobile-remote - Mobile Remote Controller surface (canonical on app.indii.music; all phone UAs land here) | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PARTIAL | ISSUE-1814 | Studio Disconnected screen plus device chooser modal. |
| R-9 | /login, /signin, /signup, /register - Studio sign-in/sign-up bypass paths (UnauthenticatedApp > LoginForm) | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PENDING | PENDING |  |  |
| R-10 | / (signed out) - Studio LoginForm | `core/App.tsx; modules/mobile-remote/routing.ts` |  | PARTIAL | PENDING | ISSUE-1810, ISSUE-1811 | Studio sign-in (signed out): Sign In/Create Account tabs, email+password, Forgot Password. No credentials entered. |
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
| S-01 | Sidebar (expanded and collapsed) | `core/components/Sidebar.tsx` |  | PARTIAL | PENDING | ISSUE-1800, ISSUE-1801 | Sidebar expanded at 1440px; collapse not yet tested. |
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
| S-47 | Studio LoginForm | `core/components/auth/LoginForm.tsx` |  | PARTIAL | PARTIAL | ISSUE-1810, ISSUE-1811 | Studio sign-in seen at 1440 and via phone UA at app.indii.music. |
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
| L-R01 | / (Home) - founder + general | `packages/landing/src/App.tsx` |  | FAIL | FAIL | ISSUE-1808, ISSUE-1809, ISSUE-1808, ISSUE-1816 | Phone 375px: hero blank until ~20-25 s; waitlist form, now-what cards render; no horizontal scroll. |
| L-R02 | /accept-invitation - both | `packages/landing/src/App.tsx` |  | PARTIAL | PARTIAL |  | Renders at both widths. "Send sign-in link" not exercised (sends email). |
| L-R03 | /login - both | `packages/landing/src/App.tsx` |  | FAIL | FAIL | ISSUE-1810, ISSUE-1811 | Both widths render cleanly; form not submitted. |
| L-R04 | /signup - both | `packages/landing/src/App.tsx` |  | FAIL | FAIL | ISSUE-1810, ISSUE-1811 | Both widths render; not submitted (creates an account). |
| L-R05 | /reset-password - both | `packages/landing/src/App.tsx` |  | FAIL | FAIL | ISSUE-1810, ISSUE-1811 | Both widths render; not submitted (sends email). |
| L-R06 | /verify-email - both | `packages/landing/src/App.tsx` |  | FAIL | FAIL | ISSUE-1815 | Direct visit claims an email was sent. |
| L-R07 | /passport - both | `packages/landing/src/App.tsx` |  | PARTIAL | PARTIAL | ISSUE-1808, ISSUE-1809 | Hero title blurred ~10 s (desktop) / ~20 s (phone); questionnaire not started. |
| L-R08 | /artist-passport - both | `packages/landing/src/App.tsx` |  | PENDING | PENDING |  | Not visited yet. |
| L-R09 | /passport/r/:code - both | `packages/landing/src/App.tsx` |  | PASS | PASS |  | Invalid code shows "This Passport link doesn't open" with a Get your own Passport button. A valid shared result not seen. |
| L-R10 | /s/:section - both (share redirect) | `packages/landing/src/App.tsx` |  | PASS | PENDING |  | /s/capabilities redirects to /#capabilities. |
| L-R11 | /n/:hook - both (share redirect) | `packages/landing/src/App.tsx` |  | PASS | PENDING |  | /n/first-song redirects to /passport?entry=first-song&source=now_what_share with matching copy. |
| L-R12 | /login-bridge - both | `packages/landing/src/App.tsx` |  | PARTIAL | PENDING |  | "Founder Preview / Continue with Google" screen read; Google sign-in not exercised. |
| L-R13 | /privacy - both | `packages/landing/src/App.tsx` |  | FAIL | PARTIAL | ISSUE-1812, ISSUE-1813 | No header or back link. |
| L-R14 | /terms - both | `packages/landing/src/App.tsx` |  | FAIL | PENDING | ISSUE-1812 | No header or back link. |
| L-R15 | /record - founder mode only (FieldRecorder) | `packages/landing/src/App.tsx` |  | PASS | PENDING | ISSUE-1806, ISSUE-1810 | Founder-only: Field Capture screen renders; mic not exercised. General mode shows the 404 page. |
| L-R16 | * (NotFound) - both | `packages/landing/src/App.tsx` |  | PASS | PASS |  | 404 "This track hasn't dropped yet. Now what?" with 3 exits (home, Passport, Sign in to Studio); both widths. |

### 2.8 Landing home-page sections

| ID | Item | Where in code | Reached from | Desk | Phone | Issues | Notes |
|---|---|---|---|---|---|---|---|
| L-H01 | Announcement bar + nav | `packages/landing/src/page.tsx` |  | PARTIAL | PENDING |  | Announcement bar and nav links seen; links not all followed. |
| L-H02 | Hero (+ screenshot carousel) | `packages/landing/src/page.tsx` |  | FAIL | PENDING | ISSUE-1808, ISSUE-1809 | Hero headline blurred at 8 s; carousel "2 / 10" cycles automatically. |
| L-H03 | Waitlist section (when preview off) | `packages/landing/src/page.tsx` |  | PARTIAL | PENDING |  | Waitlist form visible (email, consent checkbox, Create free account); not submitted. |
| L-H04 | #now-what | `packages/landing/src/page.tsx` |  | PARTIAL | PENDING |  | Now what? cards (6 situations) and reels read. |
| L-H05 | #detroit (founder only) | `packages/landing/src/page.tsx` |  | PASS | PENDING |  | Founder #detroit: text and layout fine. |
| L-H06 | Thesis section (founder only) + Thesis crawl overlay | `packages/landing/src/page.tsx` |  | PASS | PENDING |  | Thesis overlay opens from nav button; soundtrack mute, pause, speed, Download PDF, close; Escape closes. Crawl text read. PDF not downloaded. |
| L-H07 | #legacy-shift | `packages/landing/src/page.tsx` |  | PARTIAL | PENDING |  | Legacy-shift section copy read ("Stop explaining your brand..."). |
| L-H08 | #capabilities (AgentGrid) | `packages/landing/src/page.tsx` |  | PARTIAL | PENDING |  | Release lifecycle section read. |
| L-H09 | #overlooked-work | `packages/landing/src/page.tsx` |  | PENDING | PENDING |  |  |
| L-H10 | #conductor | `packages/landing/src/page.tsx` |  | PARTIAL | PENDING |  | Conductor section read. |
| L-H11 | #studio-preview | `packages/landing/src/page.tsx` |  | PARTIAL | PENDING |  | Studio preview section seen ("Start with finished music. Leave with a campaign."), CTA "Put 1 Track Through The Engine (Free Test Drive)" not followed. |
| L-H12 | #principles | `packages/landing/src/page.tsx` |  | PARTIAL | PENDING |  | Principles section ("You stay the artist. You also stay in control.") seen. |
| L-H13 | Onboarding section (founder only) | `packages/landing/src/page.tsx` |  | PASS | PENDING |  | Founder onboarding section (Start with your real catalog) with checklist, readable. |
| L-H14 | #founder-access (+ royalty calculator) | `packages/landing/src/page.tsx` |  | PARTIAL | PENDING |  | Founding Owner License $2,500 card seen; CTA not followed (payment). |
| L-H15 | #pricing | `packages/landing/src/page.tsx` |  | PARTIAL | PENDING |  | Pricing: Free $0, Start $22, Build $55, Scale $110; billing rhythm toggles; CTAs not followed. |
| L-H16 | Footer (+ founder interest/contact action) | `packages/landing/src/page.tsx` |  | PARTIAL | PENDING | ISSUE-1817 | Footer: Privacy, Terms, "Contact wiil" mailto only. |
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
| P-MO1 | mobile/ Expo app (App.tsx scaffold: sign-in state + "Critical Paths to Scaffold" list) | `mobile/App.tsx` |  | UNAVAILABLE | PENDING | ISSUE-1824 | mobile/ Expo scaffold read in code; no reachable build to inspect. |

### 2.13 Backend inventory (reference for Step 3; not inspected through the UI)

Source: `packages/firebase/src` (277 exported functions) and `packages/firebase/firestore.rules` (287 top-level collections plus user subcollections). Trigger key: C callable, S scheduled, R HTTP request, D Firestore trigger, O Storage trigger, T task queue. A trailing `*` on a callable means no caller was found in renderer, landing, admin-dashboard, desktop main or mobile sources (static check; each is an inferred gap until confirmed in the live app).

**Star correction (verified 2026-12-06):** `*` marks a callable whose deployed name has no reference in `packages/renderer`, `landing`, `admin-dashboard` or `main` (tests excluded). Checked by hand: six split-sheet callables deploy under shorter names (`createSplitSheetAgreement`, `getAgreementForSigning`, `getCollaboratorView`, `requestAgreementSignatures`, `signAgreement`, `voidAgreement`) and DO have client callers; `exportUserData` is a client-side service of the same name; `claimComputerApproval` is called over HTTP by the Electron main process. Those eight are no longer starred. `createTransfer` and `activateFounderPass` appear only in comments (release uses `releaseEscrow`; founder pass is fulfilled server-side).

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
- **functions/security** (11): claimComputerApproval(C), completeComputerApproval(C), denyComputerApproval(C), getOrganizationAccessMatrix(C), listErrorReports(C), logAuditEvent(C), persistFraudAlert(C), recordInstrumentUsage(C), registerAiContextCache(C), updateErrorReportStatus(C), updateOrganizationMemberAccess(C)
- **functions/social-connections** (1): getSocialConnectionStatus(C*)
- **functions/social-stats-sync** (1): syncPlatformStats(C)
- **functions/storage** (1): fetchStorageAssetForCanvas(C)
- **functions/trash** (2): createPurgeIntent(C), purgeTrashItems(C)
- **functions/video** (15): alignSessionMaster(C*), approveSessionEditPlan(C*), cancelVideoSession(C), claimVideoRenderJob(C), cleanupExpiredVideoSessions(S), completeVideoRenderJob(C), createVideoSession(C), dispatchCloudVideoRender(D), finalizeVideoSessionUpload(O), generateSessionEditPlan(C*), getVideoRenderReceipt(C), queueCloudVideoRender(C), reclaimStuckVideoJobs(S), retrySessionProxyJob(C*), settleVideoSessionCost(D)
- **functions/webhooks** (3): createWebhook(R), processWebhookQueue(S), sendWebhookOnEvent(D)
- **index** (29): configureCircuitBreaker(C), configureLogicalSharding(C), configureSentryCrashReporting(C), configureWebSocketKeepalive(C), enrichFanData(C), executeBigQueryQuery(C), executeVideoJob(D), exportUserData(C), generateContentStream(R), getBigQueryTableSchema(C), getGKEClusterStatus(C), healthCheck(R), healthCheckWest1(R), inngestApi(R), listBigQueryDatasets(C), listGCEInstances(C), listGKEClusters(C), provisionQASandbox(C), ragProxy(R), renderVideo(C), requestAccountDeletion(C), restartGCEInstance(C), runChaosMeshTests(C), runContentionTest(C), scaleGKENodePool(C), scrubOrphanedMedia(C), triggerLongFormVideoJob(C), triggerVideoJob(C), triggerWatchdogRecovery(C)
- **legal** (18): analyzeContract(C*), createSplitSheetAgreementCallable(C), exportSplitSheet(C), getAgreementForSigningCallable(C), getCollaboratorViewCallable(C), pandadocCreateDocument(C), pandadocGetDocumentStatus(C), pandadocGetSigningLink(C), pandadocListTemplates(C), pandadocSendDocument(C), pandadocWebhook(R), requestAgreementSignaturesCallable(C), requestMechanicalLicense(C), searchSongfile(C), sendForDigitalSignature(C), signAgreementCallable(C), verifyMechanicalLicense(C), voidAgreementCallable(C)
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

Evidence key: **live** = seen in production in this run; **code** = read from source only (not yet seen live); **blocked** = needs a signed-in studio session. Gaps are labeled **confirmed** (seen live, or proven by code) or **inferred** (reasoned from code or docs; needs a live check). Gap ids (G-nn) become ledger entries marked as missing features.

### 3.1 What the product does, module by module

**Landing site (indii.music)** (live). Sells the product and captures interest: a hero, a Founding Artist waitlist, a "Now what?" situation picker that leads into a two-minute Artist Passport diagnostic, a release lifecycle tour, a Conductor explainer, pricing (Free $0, Start $22, Build $55, Scale $110) and a $2,500 Founding Owner License card. Founder mode adds a Detroit story, a Thesis overlay and an onboarding checklist, plus a field-recording page at /record. Account pages (login, signup, reset, verify, invitation) exist on the landing host and again, with different styling, on the studio host.

**Studio shell** (live: sign-in and sidebar; code: the rest). A left sidebar of departments, a command menu (Cmd+K), a right panel (artifacts, assets, knowledge, marketing, studio controls, tool approvals, workflow), a chat overlay and agent selector, Quick Notes, Settings, Boardroom, Agent Canvas, a first-run tour, cookie consent, session-timeout overlay and a bug-report dialog.

| Module | What an artist uses it for | Evidence |
|---|---|---|
| Home (`dashboard`) | A widget board: activity, quick actions, a project timeline, "Add Widget" catalog. | live |
| Marketing (`marketing`; also `campaign`, `brand`, `publicist`, `social`, `crm`, `analytics` hidden aliases) | Plan and run release campaigns, ads, email, social posting, PR contacts, CRM and growth analytics. | live (first screen) |
| Workflow Lab (`workflow`) | Node-graph automation canvas with templates, a "Flow-Be" engine and an AI co-pilot. | live |
| Knowledge Base (`knowledge`; `notes`, `memory` folded in) | Upload documents, search them, chat with them. | live |
| Meeting Rooms (`meeting-rooms`) | Rooms where agents and the artist talk through a topic, with room memory. | live (empty state) |
| Road (`road`) | Tour planning, rider checklist, on-the-road tab. | live (Plan tab) |
| Booking Agent (`agent`) | Scout venues and promoters, run an agent loop, review outreach. | live (Scout tab) |
| Creative Director (`creative`; `video-popout`) | Generate images, audio and video; edit video sessions; creative agents. | live (first screen, no generation run) |
| Legal (`legal`; `sign`, `collaborations`) | Contract library and templates, split sheets with signing links, claims inbox. | live |
| Publishing (`publishing`) | Catalog of releases, ISWC and DSP strip, earnings, analytics. | live |
| Finance (`finance`) | Overview, budgets, royalty statements, payouts, split escrow, audit logs, anomaly detection. | live (Overview) |
| Distribution (`distribution`) | DDEX packaging, preflight, delivery status, bank/payout identity. | blocked (session ended) |
| Licensing (`licensing`) | Catalog search, license offers and requests. | blocked |
| Merch (`merch`) | Merch designer and studio, asset library, ledger. | blocked |
| Registration Center (`registration`) | Rights filings and registrations with manual-required states, canonical catalog. | blocked |
| Security (`security`) | Access control, agent encryption, API credentials, visual verifications. | blocked |
| Settings (`settings`) | Account, security, audit log, downloads, founder badge, privacy and data export. | blocked |
| Founders (`founders-recognition`, `founders-portal`, `founders-checkout`) | Founder recognition wall, portal after purchase, "Back the Vision" checkout. | blocked (checkout never exercised) |
| Command-menu-only: `files`, `history`, `marketplace`, `screenwriter`, `raw-converter`, `project-canvas`, `debug` | File browser, History and Vault, stem marketplace, lyric-to-scenes screenwriter, RAW image converter, canvas of agent blocks, multimodal test bench. | blocked |
| Internal/hidden: `observability`, `devops`, `investor`, `capture`, `desktop`, `mobile-remote`, `onboarding`, `select-org` | Ops dashboards, investor portal, quick capture, desktop shell, phone Controller, first-run onboarding, organization picker. | blocked (mobile-remote seen signed out) |
| Admin dashboard (separate package) | Token usage, founders portal, email, waitlist, prospects, access log, DDEX tracker. | blocked (sign-in) |
| Electron app / `mobile/` Expo app | Desktop shell with local FFmpeg and audio tools; a phone app that is only a scaffold. | code only |

### 3.2 Gaps

| Id | Category | Gap | Label | Evidence |
|---|---|---|---|---|
| G-01 | Artist would expect | No help center, docs, status page or support route on the landing site or in the module list. Landing contact is one mailto to a personal first-name mailbox. | confirmed (landing, module list); inferred (inside studio panels) | live footer; `MODULE_IDS`; ISSUE-1817 |
| G-02 | Backend, no UI | Video session edit-plan functions `generateSessionEditPlan`, `approveSessionEditPlan`, `alignSessionMaster`, `retrySessionProxyJob` have no client caller. | confirmed | `client_refs.txt` scan |
| G-03 | Backend, no UI | Printful print-on-demand: 9 `pod_*` callables with no client caller; Merch has a designer but no ordering/fulfillment screen. | confirmed (backend); inferred (Merch UI) | `client_refs.txt` scan |
| G-04 | Backend, no UI | `analyzeContract` (AI contract review) has no client caller; Legal shows contracts and templates. | inferred | code scan; Legal live shows no analyze control on My Contracts |
| G-05 | Backend, no UI | `ingestEarningsReport`, `enqueuePrintJob`, `getSocialConnectionStatus`, `provisionVerifiedFreeEntitlement` have no client caller (may be server-triggered). | inferred | code scan |
| G-06 | Duplicate path | `createFoundingOwnerCheckout` has no client caller; the studio checkout uses `createOneTimePayment`. Landing, README and studio disagree on whether checkout is open. | confirmed (code); live behaviour unverified | ISSUE-1424 |
| G-07 | Dead code | `createTransfer` and `activateFounderPass` are only mentioned in comments; escrow release uses `releaseEscrow`. | confirmed | code scan |
| G-08 | Discoverability | Seven modules appear only in the Cmd+K menu (`files`, `history`, `screenwriter`, `project-canvas`, `raw-converter`, `marketplace`, `debug`); `debug` is a test bench shown to every user. | confirmed (registry); live menu check pending | `moduleRegistry.ts` |
| G-09 | Duplicate modules | `campaign` and `brand` render the same MarketingDashboard as `marketing`; `social`, `publicist`, `crm`, `analytics`, `notes`, `memory` are hidden folded modules still reachable by URL. | confirmed (registry); live render check pending | `module_components.txt` |
| G-10 | Promised, not delivered | README says the app is not generally offline-capable. The roadmap's offline and sync files (`useOfflineSync`, `BackgroundSyncManager`, `SyncQueueIndicator`, `NetworkQualityMonitor`) do not exist. | confirmed (README statement); inferred (roadmap names may differ) | roadmap path check: 19 of 39 paths missing |
| G-11 | Promised, not delivered | Roadmap Phase 4 file paths are absent (`openapi.json`, `api-router.ts`, `bigquery-events.ts`, `analytics-queries.ts`, `inngest.ts`) but a TypeScript SDK exists at `packages/sdk`; its mismatch with the REST API is already ISSUE-1602. No new entry. | inferred | roadmap path check |
| G-12 | Promised, not delivered | Roadmap memory UI files absent: `MemoryBrowserPanel`, `ReflectionPanel`, `PersistentMemoryService`, `EventBusService`. | inferred | roadmap path check |
| G-13 | Landing promise | Landing says Workflow Lab links "release milestones, asset generation, and DSP triggers"; README says direct DSP delivery is not proven. | inferred | landing text; README boundary list |
| G-14 | Landing promise | Landing says "smart contract disbursements" and zero-fee ledger accounting; unchecked in Finance. | inferred | landing text |
| G-15 | Unfinishable flow | `mobile/` is a scaffold (sign-in state plus a "Critical Paths to Scaffold" list); the phone experience is the web Controller. Phone users on app.indii.music cannot reach the studio modules. | confirmed | inventory P-MO1; method note |
| G-16 | Unfinishable flow | Landing /verify-email gives no resend button and no email address, and shows "link sent" even on a direct visit. | confirmed | ISSUE-1815 |
| G-17 | Artist would expect | First-run and empty states for a brand-new account were not inspected (needs a UI-created account with email verification). | open (not exercised) | run limit |
| G-18 | Artist would expect | Quick actions on Home send the user to the wrong place ("Plan Release Timeline" opens Marketing > Campaigns). | confirmed | ISSUE-1799 |

More gaps will be added as the signed-in modules are inspected; the next session continues from the first PENDING row in section 2.

**Ledger entries for each gap:** G-01 ISSUE-1817; G-02 ISSUE-1819; G-03 ISSUE-1407 (evidence added); G-04 ISSUE-1556 (evidence added); G-05 and G-07 ISSUE-1827; G-06 ISSUE-1424 (evidence added); G-08 ISSUE-1820; G-09 ISSUE-1821; G-10 ISSUE-1822; G-11 ISSUE-1602 (existing); G-12 ISSUE-1823; G-13 ISSUE-1825; G-14 ISSUE-1826; G-15 ISSUE-1824; G-16 ISSUE-1815; G-17 none (run limit, first-run states not inspected); G-18 ISSUE-1799.

## 4. Fix order

Every new and re-observed ISSUE number appears once, grouped into batches small enough to ship as one branch each. Batches are independent; the order puts cheap and safe work first. All numbers are provisional until the ledger is merged (re-check against the latest origin/main).

| Batch | Branch idea | Issues | Why together |
|---|---|---|---|
| A | copy-and-label-cleanup | ISSUE-1803, ISSUE-1805, ISSUE-1806, ISSUE-1800, ISSUE-1801, ISSUE-1818 | Text and label fixes; no behaviour change |
| B | home-and-navigation | ISSUE-1798, ISSUE-1799, ISSUE-1820, ISSUE-1821, ISSUE-1640 (re-observed) | Home panel, quick action and what the sidebar and Cmd+K list |
| C | landing-first-impression | ISSUE-1808, ISSUE-1809, ISSUE-1816, ISSUE-1812, ISSUE-1815 | Landing hero, accessibility, phone screenshots, legal page header, verify-email |
| D | auth-and-legal-consistency | ISSUE-1810, ISSUE-1811, ISSUE-1813, ISSUE-1817, ISSUE-1765 (related, existing) | One look, one company name, one policy text, one support route |
| E | studio-reliability | ISSUE-1802, ISSUE-1807, ISSUE-1804, ISSUE-1814 | Slow Knowledge load, lost session, legal draft placeholders, device label |
| F | unwired-backend | ISSUE-1819, ISSUE-1827, ISSUE-1407 (re-observed), ISSUE-1556 (re-observed) | Functions with no screen or no caller |
| G | product-promises | ISSUE-1424 (re-observed), ISSUE-1825, ISSUE-1826, ISSUE-1822, ISSUE-1823, ISSUE-1824 | Claims and roadmap items that need a decision before building |

Run limit: the signed-in modules after Finance were not inspected, so further entries are expected from the next session.

