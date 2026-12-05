# Unit-test purge manifest — 2026-12-05

One row per removed test file. Scores come from a per-file read against a fixed
rubric (1 = no signal … 5 = guards a costly bug). Nothing scored 5 was removed,
and nothing scored 3 or higher in money, security or rights.

Restore one file: `git checkout <commit-before-purge> -- <path>`. Restore a tier: revert its commit.

| Tier | Files | Test cases | Meaning |
|---|---|---|---|
| A | 325 | 1789 | No regression signal (reviewer score 1–2): tautological, wiring-only, static text, skipped or duplicate. |
| B | 261 | 1535 | Mixed (score 3): some real behaviour, mostly wiring or presence checks. Not money, security or rights. |
| C | 276 | 2037 | Real logic (score 4) in low-stakes areas: UI, media, agent, infra, other. Removed only to reach half. |
| D | 56 | 495 | Score 3–4 like tiers B and C, but named in `.agent/test_ledger/OPEN_ISSUES_V4.md` or a living plan. Own commit so it can be reverted alone. |

Support files removed with their last user — tier A: `packages/renderer/src/core/components/__snapshots__/Sidebar.test.tsx.snap`, `packages/firebase/src/test/integration.setup.ts`, `packages/renderer/src/services/agent/sdk/test/AgentTestHarness.ts`; tier C: `packages/firebase/src/functions/knowledge/evidenceEvaluationFixtures.ts`, `packages/main/src/services/media/parity/parityFixtures.ts`.

## Tier A

| Score | Area | Cases | File | Reviewer note | Cited in |
|---|---|---|---|---|---|
| 2 | ui | 1 | `packages/admin-dashboard/src/components/modules/AIProviderMonitor.test.tsx` | Single empty-fetch case asserting static empty-state copy; no logic beyond rendering. | ERROR_LEDGER.md |
| 2 | ui | 3 | `packages/admin-dashboard/src/components/modules/AccessLog.test.tsx` | Mocked fetch rendered to static text; checks display of passed data and error copy only. |  |
| 2 | ui | 4 | `packages/admin-dashboard/src/components/modules/FoundersPortal.test.tsx` | Mocked fetch rendered to static text for 401, empty and error states; little real logic. |  |
| 2 | money | 4 | `packages/admin-dashboard/src/components/modules/TokenUsage.test.tsx` | Renders server-computed spend and tokens passed through a mocked fetch; no aggregation logic tested. |  |
| 2 | infra | 2 | `packages/admin-dashboard/src/firebase.test.ts` | Asserts Firebase SDK init call arguments from env; wiring only, SDK mocked entirely. |  |
| 2 | infra | 2 | `packages/admin-dashboard/src/lib/foundingArtistAdmin.test.ts` | Asserts callable name and that arguments pass through unchanged; pure wiring. |  |
| 2 | infra | 2 | `packages/firebase/src/__tests__/video_generation_registration.test.ts` | Greps source text for absent strings; brittle, no behaviour exercised. |  |
| 2 | infra | 3 | `packages/firebase/src/analytics/instagramContentConnection.contract.test.ts` | AST and text contract on scope arrays and call arguments; restates constants across files. | OPEN_ISSUES_V4.md |
| 1 | data | 21 | `packages/firebase/src/functions/analytics/__tests__/bigquery-pipeline.test.ts` | Never imports production code; asserts on local constants, arithmetic and Math.random sampling. | OPEN_ISSUES_V4.md |
| 1 | security | 20 | `packages/firebase/src/functions/api/__tests__/router.test.ts` | Assigns local variables then asserts them; never calls the router and cites removed routes. |  |
| 1 | media | 1 | `packages/firebase/src/functions/creative/__tests__/gateway.integration.test.ts` | describe.skip; when enabled it calls live Gemini and Storage and skips silently without credentials. | ERROR_LEDGER.md |
| 1 | agent | 1 | `packages/firebase/src/functions/knowledge/evaluation/TypeSafeEvidenceProvider.live.test.ts` | Skipped unless RUN_TYPESAFE_EVIDENCE_EVAL is set; live provider call asserts only metric ranges, network-dependent. |  |
| 2 | data | 3 | `packages/firebase/src/functions/music/getCanonicalMusicCatalogIntelligence.test.ts` | Mostly asserts mocks were called and an empty report shape; admission is covered again in musicRightsTrashAdmission. |  |
| 2 | infra | 5 | `packages/firebase/src/functions/orchestration/inngestDurableExecution.test.ts` | Regex and substring checks over source text only; proves wiring text exists, not runtime behaviour. | OPEN_ISSUES_V4.md |
| 2 | media | 3 | `packages/firebase/src/functions/print/enqueuePrintJob.test.ts` | Self-labelled structural; checks plan dimensions but never the Firestore enqueue, and the unauthenticated test is a bare toThrow. |  |
| 2 | infra | 33 | `packages/firebase/src/functions/webhooks/__tests__/dispatcher.test.ts` | Most cases re-run arithmetic and literals inline, not the dispatcher; only lease and enqueue tests call real code. |  |
| 1 | media | 2 | `packages/firebase/src/lib/image_edit_vertex.test.ts` | Only asserts a single mock was called; cannot distinguish clients or check request or output, despite dual-client title. |  |
| 2 | media | 10 | `packages/firebase/src/lib/layer1_vertex_integrations.test.ts` | Zod schemas are defined inside the test, not imported; mocked model output is validated against them, and constants are restated. |  |
| 2 | infra | 1 | `packages/firebase/src/observability/__tests__/GcpErrorReporter.test.ts` | Asserts string formatting of a custom error message passed to a mocked reporter; no failure-path decision. |  |
| 2 | infra | 2 | `packages/firebase/src/observability/__tests__/logger.test.ts` | Checks JSON.stringify-style log output and default severity; formatting only, no production-risk decision. |  |
| 2 | ui | 8 | `packages/landing/src/components/passport/horizonMotion.test.ts` | Pins animation tuning constants and easing outputs; no user-facing data or logic at stake. |  |
| 2 | ui | 3 | `packages/landing/src/components/videoSpots.test.tsx` | Mostly presence checks on rendered placeholders and switcher text; one hero modal click asserts a preview event. |  |
| 2 | other | 3 | `packages/landing/src/lib/passportAnalytics.test.ts` | Mostly asserts that mocked gtag and fbq were called with arguments the test set up; session ID check is trivial. |  |
| 2 | ui | 3 | `packages/landing/src/pages/NowWhatAndNotFound.test.tsx` | Redirect tests only check a route target rendered; 404 test is static text and link presence. |  |
| 2 | ui | 3 | `packages/landing/src/pages/SectionShareRedirect.test.tsx` | Trivial route mapping plus file-exists check on preview images; little logic exercised. |  |
| 2 | ui | 6 | `packages/landing/src/three/signals.test.ts` | Mostly setter/getter round-trips; only pulse cap and id uniqueness carry logic. |  |
| 2 | security | 1 | `packages/main/src/handlers/auth.login-google.test.ts` | Single assertion that a stubbed handler returns a disabled reason; no real auth logic exercised. |  |
| 2 | infra | 4 | `packages/main/src/handlers/daw.test.ts` | Mostly registration presence and spy-wired start/stop; broadcast assertion only checks forwarding to a mock send. |  |
| 2 | security | 8 | `packages/main/src/handlers/deeplink.test.ts` | Mostly repeats deeplink.security blocking cases, checking log warn strings and mock sends. |  |
| 2 | media | 1 | `packages/main/src/services/MasteringService.test.ts` | Only checks ffmpeg args, error passthrough and absence of logged paths; no mastering logic exercised. |  |
| 2 | media | 2 | `packages/main/src/services/blender/BlenderService.test.ts` | Almost all log-hygiene assertions; one missing-file check; no render or command logic exercised. |  |
| 2 | agent | – | `packages/mcp-server-harness/src/toolResponses.test.ts` | Checks string fragments of static catalog and error text; little real logic. |  |
| 2 | ui | 18 | `packages/renderer/src/components/__tests__/AgentModePicker.test.tsx` | Mostly testid and static-text presence checks with store mocked; little real behaviour. |  |
| 2 | ui | 6 | `packages/renderer/src/components/kokonutui/ai-input-search.a11y.test.tsx` | Mostly axe run and aria-label presence; loading and Enter submit already covered elsewhere. |  |
| 2 | ui | 4 | `packages/renderer/src/components/kokonutui/ai-input-search.mobile.test.tsx` | Asserts Tailwind class names exist on buttons; no behaviour exercised. |  |
| 2 | ui | 4 | `packages/renderer/src/components/kokonutui/file-upload.a11y.test.tsx` | Mainly axe and focus-class regex checks; size error assertion repeated in the non-a11y file. |  |
| 2 | ui | 5 | `packages/renderer/src/components/layout/SmartNextActionBanner.test.tsx` | Store and judge mocked; mostly checks text presence and navigation call wiring. |  |
| 2 | ui | 4 | `packages/renderer/src/components/layout/ThreePanelDashboard.test.tsx` | Asserts CSS class names on layout elements; regression guard is class presence, not behaviour. |  |
| 2 | ui | 4 | `packages/renderer/src/components/project/ResourceTree.ui.test.tsx` | Only checks loading spinner and static empty-state text with store mocked. |  |
| 2 | ui | 2 | `packages/renderer/src/components/shared/LanguageSelector.test.tsx` | Option list and changeLanguage call with i18n mocked; little logic beyond wiring. |  |
| 2 | ui | 2 | `packages/renderer/src/components/studio/PropertiesPanel.test.tsx` | Only role and aria-expanded presence plus action rendering; comment says the first test is expected to fail. |  |
| 2 | ui | 2 | `packages/renderer/src/components/studio/observability/TraceViewer.a11y.test.tsx` | Click-based selection with Firestore and children mocked; focus and class checks are presence-level. |  |
| 2 | ui | 4 | `packages/renderer/src/components/studio/observability/TraceViewer.interaction.test.tsx` | Tab toggling and aria linkage with child panels mocked; checks static attributes and testids. |  |
| 2 | ui | 1 | `packages/renderer/src/components/ui/ConfirmDialog.root.test.tsx` | Single test that mounts the dialog root and clicks Cancel; mostly framework wiring. |  |
| 2 | ui | 3 | `packages/renderer/src/components/ui/DeptLoader.a11y.test.tsx` | Role, aria-live, default text and axe presence checks on a static loader. |  |
| 2 | ui | 2 | `packages/renderer/src/components/ui/DropdownMenu.test.tsx` | Mostly exercises Radix menu open and submenu rendering; type default guards form submit only. |  |
| 2 | ui | 1 | `packages/renderer/src/components/ui/badge.test.tsx` | Only checks className passthrough and absence of default class names; styling wiring, no behaviour. |  |
| 2 | ui | 9 | `packages/renderer/src/components/ui/button.test.tsx` | Mostly Tailwind class assertions and default render; disabled/loading/asChild cases repeat the interaction file. |  |
| 2 | ui | 1 | `packages/renderer/src/components/ui/prompt-input-auto-label.test.tsx` | Single aria-label presence check; already covered by the actions file's tooltip-label tests. |  |
| 2 | ui | 1 | `packages/renderer/src/core/AppShell.boardroomLazy.test.tsx` | Mocks every module; only checks that a lazy import fires on mode switch. Wiring and perf-style check. | OPEN_ISSUES_V4.md, boardroom-modernization-plan-2026-11-19.md |
| 2 | ui | 2 | `packages/renderer/src/core/components/ChatOverlay.identity.test.tsx` | Mostly static header text and a minimize click; boardroom suppression is the one real decision, otherwise presence checks. |  |
| 2 | ui | 1 | `packages/renderer/src/core/components/ConversationHistoryList.perf.test.tsx` | Counts motion li renders via spy after rerender; pins memoization, not behaviour. Implementation-coupled. |  |
| 2 | ui | 6 | `packages/renderer/src/core/components/Sidebar.test.tsx` | Mostly presence and click wiring with mocked store; snapshot tests add little signal |  |
| 2 | ui | 14 | `packages/renderer/src/core/components/SidebarNavigation.test.tsx` | Renders whole App with modules mocked; checks static testids and sidebar text, overlaps Sidebar tests | ERROR_LEDGER.md, OPEN_ISSUES_V4.md |
| 2 | ui | 3 | `packages/renderer/src/core/components/Toast.test.tsx` | Static text and button presence checks on a trivial component; dismiss callback only |  |
| 2 | ui | 7 | `packages/renderer/src/core/components/__tests__/AgentCanvasPanel.test.tsx` | Mocked store; checks conditional render, button callbacks and a z-index class string; little real logic |  |
| 2 | ui | 6 | `packages/renderer/src/core/components/__tests__/AgentCanvasToggle.test.tsx` | Presence and aria-label checks on a toggle with mocked store; click forwards to mock |  |
| 2 | ui | 1 | `packages/renderer/src/core/components/chat/ChatMessage.canvasPush.test.tsx` | Renders card from tool result text; checks presence and forwards click to mocked toggle |  |
| 2 | ui | 1 | `packages/renderer/src/core/components/chat/ChatMessage.companion.test.tsx` | Checks collapsed default and expand toggle text visibility; UI-only with mocked store and motion |  |
| 2 | ui | 4 | `packages/renderer/src/core/components/chat/JsonViewer.test.tsx` | Toggle text and aria wiring checks on a display component with a single axe pass |  |
| 2 | ui | 2 | `packages/renderer/src/core/components/chat/ThoughtChain.test.tsx` | Checks aria-expanded toggle and text visibility on a display component |  |
| 2 | ui | 16 | `packages/renderer/src/core/components/chat/__tests__/ToolOutputRenderer.test.tsx` | Many repeated click and attribute checks; click-through to mocked store and annotator stub |  |
| 2 | ui | 5 | `packages/renderer/src/core/components/command-bar/AttachmentList.test.tsx` | Presence and callback checks with lucide icons stubbed; one filename-based icon rule |  |
| 2 | ui | 6 | `packages/renderer/src/core/components/command-bar/LiveConversationButton.test.tsx` | Aria and title text per phase plus click forwarding to mocked service; mostly presence |  |
| 2 | ui | 5 | `packages/renderer/src/core/components/command-bar/PromptArea.a11y.test.tsx` | Checks button presence and class-name substrings; mode picker open is the only behavior | ERROR_LEDGER.md |
| 2 | data | 3 | `packages/renderer/src/core/store/slices/Keeper_Store_Persistence.test.ts` | Asserts mocked SessionService called with args passed in; relies on sleeps and long waitFor timeouts |  |
| 1 | data | 28 | `packages/renderer/src/core/store/slices/__tests__/analyticsSlice.test.ts` | Never imports the slice; tests Array.slice and local literals, so it guards nothing in production |  |
| 2 | distribution | 4 | `packages/renderer/src/core/store/slices/distributionSlice.test.ts` | Asserts connect called with the registry list and creds the test passed in; mostly proves wiring. |  |
| 2 | ui | 3 | `packages/renderer/src/core/zLayers.test.ts` | Mostly greps component source files for Z_LAYER names; only the ordering check touches real values. | OPEN_ISSUES_V4.md |
| 1 | agent | 7 | `packages/renderer/src/hooks/useAgentStream.test.ts` | Only checks initial state and that stream, stop and reset are functions; no streaming behaviour tested. |  |
| 2 | agent | 6 | `packages/renderer/src/hooks/useContextStack.test.ts` | Mostly typeof and defined checks on hook shape; push and clear get one shallow assertion each. |  |
| 1 | agent | 5 | `packages/renderer/src/hooks/useMemoryQuery.test.ts` | Only initial-state and typeof checks; no query or memory behaviour is exercised. |  |
| 1 | infra | 9 | `packages/renderer/src/hooks/useObservability.test.ts` | Mostly typeof and defined checks plus a count of at least zero; no tracing behaviour verified. |  |
| 2 | ui | 2 | `packages/renderer/src/modules/agent/components/AgentDashboard.test.tsx` | Presence checks for children and static i18n key text with sidebar and toolbar mocked; mostly wiring. |  |
| 2 | ui | 5 | `packages/renderer/src/modules/analytics/components/PlatformConnector.test.tsx` | Mostly static card-text and button-label presence checks with services mocked to false. |  |
| 2 | ui | 8 | `packages/renderer/src/modules/analytics/components/PlatformWalkthroughModal.test.tsx` | Mostly static guide text presence checks; step toggle and connect callback are thin. |  |
| 2 | ui | 20 | `packages/renderer/src/modules/boardroom/BoardroomModule.test.tsx` | Mock-heavy layout and class-presence assertions on boardroom panes; little business logic pinned. | OPEN_ISSUES_V4.md, boardroom-completion-runbook-2026-11-21.md, boardroom-modernization-plan-2026-11-19.md |
| 2 | ui | 1 | `packages/renderer/src/modules/boardroom/boardroomClassHygiene.test.ts` | Source-text grep for banned Tailwind class strings; static style lint, no behaviour exercised. | OPEN_ISSUES_V4.md, boardroom-completion-runbook-2026-11-21.md |
| 2 | ui | 9 | `packages/renderer/src/modules/boardroom/components/BoardroomRightRail.test.tsx` | Mostly tab presence and click-calls-mock wiring; handoff highlight timer is the only real logic. | OPEN_ISSUES_V4.md |
| 2 | ui | 4 | `packages/renderer/src/modules/capture/GhostCapture.test.tsx` | Header and button label presence checks; upload preview test asserts only absence of analysis wording. |  |
| 1 | ui | 2 | `packages/renderer/src/modules/creative/__tests__/QA_RuntimeVerification.test.tsx` | Only renders two components and checks button or heading text exists; a render-without-crash check. |  |
| 2 | ui | 2 | `packages/renderer/src/modules/creative/components/AnnotationPalette.interaction.test.tsx` | Click callback and settings-open callback; active state checked by ring class only. |  |
| 2 | ui | 2 | `packages/renderer/src/modules/creative/components/BrandAssetsDrawer.a11y.test.tsx` | Accessible-name presence checks on two buttons with store and toast mocked; little behaviour. |  |
| 2 | ui | 4 | `packages/renderer/src/modules/creative/components/CandidatesCarousel.interaction.test.tsx` | Clicks forward callbacks with index; empty state and badge presence only, little logic. |  |
| 2 | ui | 1 | `packages/renderer/src/modules/creative/components/CanvasEditorPortal.test.tsx` | Mostly checks React portal and context behaviour, which is framework behaviour; thin wrapper. |  |
| 2 | ui | 10 | `packages/renderer/src/modules/creative/components/CanvasToolbar.test.tsx` | Mostly asserts mocked callbacks fire on click and buttons exist; one branch check. |  |
| 1 | ui | 1 | `packages/renderer/src/modules/creative/components/CreativeCanvas.interaction.test.tsx` | Presence checks for container and input with fabric and services fully mocked; close callback only. |  |
| 2 | ui | 1 | `packages/renderer/src/modules/creative/components/CreativeDaisychain.interaction.test.tsx` | Store mock; click opens canvas but final assertions are only element presence. |  |
| 1 | ui | 1 | `packages/renderer/src/modules/creative/components/CreativeDaisychain12.interaction.test.tsx` | Defines its own Showroom and builder mocks in-file; asserts mocked toast and callback calls, so it tests the harness. |  |
| 2 | ui | 3 | `packages/renderer/src/modules/creative/components/CreativeGallery.a11y.test.tsx` | Asserts class-name substrings and title presence only; no interaction or behaviour. |  |
| 2 | ui | 5 | `packages/renderer/src/modules/creative/components/CreativeGallery.test.tsx` | Mostly empty-state and text presence; aria-label checks repeat the a11y file. | OPEN_ISSUES_V4.md |
| 2 | ui | 2 | `packages/renderer/src/modules/creative/components/StudioSettingsPanel.test.tsx` | Static copy and title-attribute checks only; store fully mocked. |  |
| 2 | ui | 4 | `packages/renderer/src/modules/creative/components/__tests__/BrandCompliancePanel.test.tsx` | Scan service mocked; mostly renders mocked report values and checks override input wiring. | OPEN_ISSUES_V4.md |
| 2 | ui | 7 | `packages/renderer/src/modules/creative/components/__tests__/CanvasActionRail.test.tsx` | Every action is a mocked callback checked for being called; structural routing only. | OPEN_ISSUES_V4.md |
| 2 | ui | 12 | `packages/renderer/src/modules/creative/components/__tests__/CanvasHeader.test.tsx` | Mostly prop-to-callback wiring and label text; one precedence rule checked. | OPEN_ISSUES_V4.md |
| 2 | ui | 3 | `packages/renderer/src/modules/creative/components/__tests__/CreativeClipboard.test.tsx` | Checks layout class strings and empty render; no behaviour beyond class presence. |  |
| 2 | ui | 28 | `packages/renderer/src/modules/creative/components/__tests__/InfiniteCanvasHUD.test.tsx` | Mostly prop-to-callback and aria-pressed checks; some enable/disable gating, no real logic. |  |
| 2 | ui | 2 | `packages/renderer/src/modules/creative/components/whisk/__tests__/WhiskDropZone.a11y.test.tsx` | Axe scan is real, but second test loops buttons with an empty branch; little behaviour checked. |  |
| 2 | ui | 10 | `packages/renderer/src/modules/creative/components/whisk/__tests__/WhiskPresetStyles.test.tsx` | Mostly restates preset constants and counts; one target-media branch checked against a mocked store. |  |
| 2 | media | 3 | `packages/renderer/src/modules/creative/video/TheAnarchist.test.tsx` | Try/catch swallows errors; asserts only Array.isArray and a ghost-id no-op; impossible-state test is a single setter. |  |
| 2 | ui | 6 | `packages/renderer/src/modules/creative/video/VideoWorkflow.loading.test.tsx` | Only checks static overlay text per store status; children and hooks mocked, no behaviour pinned. |  |
| 2 | media | 4 | `packages/renderer/src/modules/creative/video/VideoWorkflow.veo.test.tsx` | Relies on real setTimeout delays to drive mocked job callbacks; asserts mocked history write of metadata it arranged. |  |
| 2 | ui | 1 | `packages/renderer/src/modules/creative/video/components/DailiesStrip.test.tsx` | Only checks CSS class names and data attribute for focused layout; child DailyItem mocked out. |  |
| 2 | ui | 2 | `packages/renderer/src/modules/creative/video/components/DailyItem.test.tsx` | Smoke render of video src and keyboard handler; largely repeated by the a11y suite. |  |
| 2 | ui | 5 | `packages/renderer/src/modules/creative/video/components/ReviewStep.test.tsx` | Mostly text presence and click-to-callback; remove-button test passes vacuously behind an if guard. |  |
| 2 | rights | 2 | `packages/renderer/src/modules/creative/video/components/SongIntakeQuestionnaire.test.tsx` | Mostly checks mocked answer service called with arranged args; source-relationship test is text presence only. |  |
| 2 | ui | 1 | `packages/renderer/src/modules/creative/video/components/VideoStage.test.tsx` | Asserts only aria-label strings and focus-visible class names on two buttons. |  |
| 2 | ui | 3 | `packages/renderer/src/modules/creative/video/components/ZoomableTimeline.a11y.test.tsx` | Axe scan and role/name presence checks on zoom buttons and region; no behaviour asserted. |  |
| 2 | media | 4 | `packages/renderer/src/modules/creative/video/editor/components/NLETrackScrubCanvas.test.tsx` | Mostly canvas attribute presence; the playhead rerender test ends in toBeInTheDocument with no pixel assertion. | OPEN_ISSUES_V4.md |
| 2 | ui | 3 | `packages/renderer/src/modules/creative/video/editor/components/VideoPropertiesPanel.test.tsx` | One keyframe-frame assertion; other test only checks updateClip was called and rest is presence checks. |  |
| 2 | media | 7 | `packages/renderer/src/modules/creative/video/storyboard.test.ts` | Beat-quantization tests recompute arithmetic inside the test without calling production code; schema parse checks are thin. |  |
| 2 | ui | 8 | `packages/renderer/src/modules/crm/CRMDashboard.test.tsx` | Store, dialogs and motion mocked; mostly static text presence, plus one confirm-then-delete call check. |  |
| 1 | ui | 1 | `packages/renderer/src/modules/dashboard/Dashboard.test.tsx` | Child component mocked to a div; asserts only that the mocked test id appears. | ERROR_LEDGER.md |
| 2 | ui | 1 | `packages/renderer/src/modules/dashboard/components/CustomDashboard.responsive.test.tsx` | Only asserts Tailwind class names on containers with widgets mocked; wiring and presence, no behaviour. |  |
| 2 | ui | 2 | `packages/renderer/src/modules/dashboard/components/EntryOverlay.test.tsx` | Checks a greeting heading and a single dismiss button presence; dismiss only forwards the callback. |  |
| 1 | ui | 1 | `packages/renderer/src/modules/dashboard/components/GlobalSettings.test.tsx` | Only checks a mocked SettingsPanel test id renders; no logic exercised. |  |
| 2 | ui | 7 | `packages/renderer/src/modules/dashboard/components/NewProjectModal.test.tsx` | Mostly aria labels, close button and backdrop presence; loading and error paths repeat the pulse file. |  |
| 2 | ui | 4 | `packages/renderer/src/modules/dashboard/components/QuickActions.test.tsx` | Label presence and click-to-setModule wiring; tooltip data-state checks test Radix library behaviour. |  |
| 2 | ui | 4 | `packages/renderer/src/modules/dashboard/components/WorkspaceCanvas.perf.test.tsx` | Mostly text presence per card type despite perf name; only dismiss-callback wiring has any assertion value. |  |
| 2 | ui | 2 | `packages/renderer/src/modules/dashboard/components/dashboardWidgetDefinitions.test.ts` | Key-equality of two registries plus label truthiness; restates config, catches only missing-entry drift. |  |
| 1 | ui | 9 | `packages/renderer/src/modules/debug/MultimodalGauntlet.test.tsx` | Only static title, step label and status attribute presence checks; no logic exercised. |  |
| 2 | ui | 5 | `packages/renderer/src/modules/desktop/DesktopDashboard.test.tsx` | Mostly label presence; checks status text flips only on electronAPI presence, a small honesty guard. |  |
| 2 | infra | 3 | `packages/renderer/src/modules/devops/DevopsDashboard.test.tsx` | Mostly read-only banner text and absent-button checks; invented-time regex and dev-port check are thin guards. |  |
| 2 | distribution | 14 | `packages/renderer/src/modules/distribution/DistributionDashboard.test.tsx` | Mostly testid presence and tab-click wiring with every child panel mocked to a stub div. |  |
| 2 | distribution | 10 | `packages/renderer/src/modules/distribution/components/__tests__/RegistrationChecklistPanel.test.tsx` | Mostly click-to-setter routing checks; only audio-spec warning and label text exercise real logic. |  |
| 2 | distribution | 2 | `packages/renderer/src/modules/distribution/components/__tests__/TransferPanel.test.tsx` | Echoes mocked stored credentials into inputs; presence check for panel; little decision logic pinned. |  |
| 2 | money | 1 | `packages/renderer/src/modules/finance/components/AnomalyDetector.test.tsx` | Single test of static unavailable copy and absent buttons; honesty intent but only text presence. |  |
| 2 | money | 4 | `packages/renderer/src/modules/finance/components/EarningsDashboard.test.tsx` | Loading, error, empty and success text presence with hook and children mocked; few decisions pinned. |  |
| 1 | ui | 3 | `packages/renderer/src/modules/finance/components/MerchandiseDashboard.test.tsx` | Static heading and label presence with recharts and MerchTable stubbed; no logic exercised. |  |
| 2 | money | 4 | `packages/renderer/src/modules/founders/FoundersCheckout.test.tsx` | Mostly static text presence across screens; only the payment-failure message is a real behaviour check. |  |
| 2 | ui | 3 | `packages/renderer/src/modules/handoffViews.test.ts` | Restates trivial fallback defaults of pure resolver functions; little regression value. |  |
| 2 | ui | 5 | `packages/renderer/src/modules/history/HistoryDashboard.test.tsx` | Mostly static title and filter text presence; one missing-timestamp label check is real. |  |
| 2 | security | 1 | `packages/renderer/src/modules/investor/InvestorPortal.test.tsx` | Only text presence and absence on a static unavailable page; weak guard for access decision. |  |
| 2 | ui | 6 | `packages/renderer/src/modules/knowledge/KnowledgeBase.tabs.test.tsx` | Tab presence and feature-flag visibility with services mocked; little behavioural logic checked. |  |
| 2 | rights | 6 | `packages/renderer/src/modules/legal/LegalDashboard.test.tsx` | Mostly tab and text presence; analysis result check just echoes mocked AI output. |  |
| 2 | ui | 1 | `packages/renderer/src/modules/legal/components/ContractLoadError.test.tsx` | Presentation-only: static alert text and retry callback count; covered by MyContracts error path. |  |
| 2 | rights | 3 | `packages/renderer/src/modules/licensing/LicensingDashboard.test.tsx` | Hook fully mocked; mostly text presence and one click-forwards-to-mock wiring check. |  |
| 2 | ui | 7 | `packages/renderer/src/modules/marketing/MarketingDashboard.tabs.test.tsx` | Tab selection and stubbed child mounts with children mocked; little logic beyond tab wiring. |  |
| 1 | ui | 1 | `packages/renderer/src/modules/marketing/MarketingDashboard.test.tsx` | Single static text presence check with child and hook mocked; no behaviour asserted. |  |
| 2 | ui | 4 | `packages/renderer/src/modules/marketing/components/BrandManager.test.tsx` | Mostly static text and tab presence; audit check echoes a mocked AI score. |  |
| 1 | ui | 2 | `packages/renderer/src/modules/marketing/components/CampaignDashboard.pulse.test.tsx` | Two static presence checks on loader and heading text with hook and children mocked. |  |
| 2 | ui | 1 | `packages/renderer/src/modules/marketing/components/CampaignDetail.test.tsx` | Single render test asserting badge text, CSS class and error alert text; presentation only. |  |
| 2 | ui | 4 | `packages/renderer/src/modules/marketing/components/CampaignList.test.tsx` | Card is mocked; checks count text, button wiring and empty-state strings. |  |
| 2 | ui | 8 | `packages/renderer/src/modules/marketing/components/CampaignManager.test.tsx` | Children mocked; checks callback wiring and state forwarding; execute path covered by integration file. |  |
| 2 | ui | 6 | `packages/renderer/src/modules/marketing/components/CreateCampaignModal.a11y.test.tsx` | Mostly aria attribute and label presence; escape and backdrop close are the only behaviour checks. |  |
| 2 | other | 1 | `packages/renderer/src/modules/marketing/components/InfluencerBountyBoard.test.tsx` | Single test: list render and copy-to-clipboard of a mocked link; little logic. |  |
| 2 | ui | 9 | `packages/renderer/src/modules/marketing/components/IntelligenceCampaignModal.a11y.test.tsx` | Mostly aria attribute and label presence checks plus axe scan; test titles overstate what is checked. |  |
| 2 | ui | 1 | `packages/renderer/src/modules/marketing/components/MarketingToolbar.test.tsx` | Single typing test asserting onChange fires on a controlled input; wiring only. |  |
| 2 | ui | 4 | `packages/renderer/src/modules/memory/MemoryDashboard.test.tsx` | Mostly tab-label presence checks; only the ingest-failure toast asserts behaviour. |  |
| 2 | ui | 9 | `packages/renderer/src/modules/merchandise/MerchDashboard.test.tsx` | Loose regex text-presence checks on stats with hook mocked; no real calculation asserted. |  |
| 2 | ui | 1 | `packages/renderer/src/modules/merchandise/components/InventoryTracker.test.tsx` | Static presence of disabled button, title text and empty state; one test. |  |
| 2 | ui | 5 | `packages/renderer/src/modules/merchandise/components/Merchandise.test.tsx` | Presence checks of titles, prices, loading and error text with hook mocked; overlaps MerchDashboard test. |  |
| 2 | ui | 3 | `packages/renderer/src/modules/merchandise/components/StandardMerch.pulse.test.tsx` | Loader check uses fallback OR chain, near-tautological; other checks are static text presence. |  |
| 2 | ui | 5 | `packages/renderer/src/modules/merchandise/components/StandardProductCard.responsive.test.tsx` | Mostly text and attribute presence on a dumb card; rating-star count check is only real part. |  |
| 2 | ui | 6 | `packages/renderer/src/modules/merchandise/components/__tests__/LayersPanel.test.tsx` | Click-to-callback wiring with mocked icons; empty and list render presence checks. |  |
| 2 | ui | 6 | `packages/renderer/src/modules/mobile-remote/components/IpadSurfacePrompt.test.tsx` | Mostly text and button presence; sessionStorage flag on dismiss is the only logic. |  |
| 2 | ui | 2 | `packages/renderer/src/modules/mobile-remote/components/JevRemoteHintBar.test.tsx` | Static render of a presentational bar from a fixture; null and callback checks only. |  |
| 2 | ui | 6 | `packages/renderer/src/modules/mobile-remote/components/VoiceTextViewingStage.test.tsx` | Mostly prop rendering and callback wiring; placeholder and inline status presence checks. |  |
| 2 | ui | 3 | `packages/renderer/src/modules/notes/__tests__/NotesModule.test.tsx` | Store mocked to return state; only checks static sync-status text strings render. |  |
| 2 | security | 4 | `packages/renderer/src/modules/observability/AdminLockScreen.test.tsx` | Gate branches driven entirely by a mocked hook; checks text per state, no real access decision exercised. |  |
| 2 | infra | 1 | `packages/renderer/src/modules/observability/components/HealthPanel.test.tsx` | Single test of static unavailable-text rendering with Firestore and control-plane mocked. |  |
| 2 | infra | 1 | `packages/renderer/src/modules/observability/components/MetricsDashboard.test.tsx` | Single render test checking p95 formatting and trace count text; service and charts mocked. |  |
| 2 | ui | 2 | `packages/renderer/src/modules/onboarding/OnboardingModal.a11y.test.tsx` | Presence checks for aria-labels and a CSS class string; no behaviour or state logic exercised. |  |
| 2 | ui | 5 | `packages/renderer/src/modules/publicist/PublicistDashboard.test.tsx` | Hook mocked with fixed data; checks static text presence for sidebar, cards, loading and contact tab. |  |
| 2 | ui | 2 | `packages/renderer/src/modules/publishing/components/ReleaseStatusCard.test.tsx` | Asserts Tailwind container class names and aria labels on rendered card; no behaviour exercised. |  |
| 2 | ui | 10 | `packages/renderer/src/modules/publishing/components/ReleaseWizard.test.tsx` | Mostly hook-mocked wiring and field presence; only the parseAiTools parser test checks real output. | OPEN_ISSUES_V4.md |
| 2 | media | 4 | `packages/renderer/src/modules/raw-converter/RawConverterModule.test.tsx` | Mostly static text checks on render; one assertion on args passed to mocked electronAPI convert. |  |
| 2 | rights | 6 | `packages/renderer/src/modules/registration/components/RightsRegistrationWalkthroughModal.test.tsx` | Mostly static guide text and tab rendering; save check only asserts a test-double callback call. |  |
| 2 | rights | 3 | `packages/renderer/src/modules/registration/services/RightsSubscriptionService.test.ts` | Mostly asserts Firestore collection/where/limit args and callable payloads against mocks the test arranged. |  |
| 2 | security | 3 | `packages/renderer/src/modules/security/AgentEncryptionPane.test.tsx` | Renders counts and signed/unsigned labels from a mocked diagnostics snapshot; mostly wiring to display text. |  |
| 2 | security | 4 | `packages/renderer/src/modules/security/ApiCredentialsPane.test.tsx` | Renders mocked listConfigured results and error text; loading, count and configured labels, no real logic. |  |
| 1 | ui | 4 | `packages/renderer/src/modules/security/SecurityDashboard.test.tsx` | Smoke presence of headings and placeholder absence; no behaviour or state asserted. |  |
| 2 | ui | 18 | `packages/renderer/src/modules/settings/SettingsPanel.test.tsx` | Mostly nav clicks, class checks and static text; absence checks for dev write tool are weak signal. |  |
| 2 | distribution | 1 | `packages/renderer/src/modules/settings/components/DownloadHub.test.tsx` | Static link count and label text; no logic exercised beyond rendering constants. |  |
| 2 | ui | 3 | `packages/renderer/src/modules/settings/components/__tests__/SettingsModal.test.tsx` | Open/closed presence and close callback wiring; SettingsPanel mocked, trivial modal shell. |  |
| 2 | agent | 7 | `packages/renderer/src/modules/settings/settings-panel/MasterPlaybookSection.test.tsx` | Mostly static section text and tab switches; add/remove rule UI and save call with thin state checks. |  |
| 1 | ui | 5 | `packages/renderer/src/modules/social/SocialDashboard.test.tsx` | Header, button and stat label presence checks with hook mocked; no behaviour beyond opening modals. |  |
| 2 | ui | 1 | `packages/renderer/src/modules/social/components/SocialFeed.profile.test.tsx` | Single navigation click path with hooks and profile header mocked; checks arranged userId args. |  |
| 2 | ui | 5 | `packages/renderer/src/modules/touring/components/RiderChecklist.test.tsx` | Empty/loading/static rendering plus add and delete wiring calls against a hook mocked with arranged returns. |  |
| 2 | ui | 2 | `packages/renderer/src/modules/touring/components/TourMap.test.tsx` | Mostly counts mocked Maps constructor calls and marker totals; missing-key test only checks static fallback text |  |
| 2 | agent | 3 | `packages/renderer/src/modules/workflow/TheArchitect.test.tsx` | Three validateConnection cases largely repeat validationUtils.test.ts type-compatibility matrix |  |
| 2 | ui | 8 | `packages/renderer/src/modules/workflow/components/UniversalNode.test.tsx` | Mostly static text and CSS class or inline size presence checks on a mocked Handle |  |
| 2 | infra | 2 | `packages/renderer/src/services/FirestoreService.e2eSubscribe.test.ts` | Exercises e2e mock-mode pub-sub harness; uses real sleeps and waitFor timing | OPEN_ISSUES_V4.md |
| 2 | money | 2 | `packages/renderer/src/services/MembershipService.circuitbreaker.test.ts` | Quota halt loop and upsell maxAllowed; largely repeats CostCircuitBreaker quota test |  |
| 2 | money | 2 | `packages/renderer/src/services/MembershipService.cost_predictor.test.ts` | CostPredictor is spied to a fixed value; only checkBudget comparison, repeats budget file |  |
| 1 | money | 1 | `packages/renderer/src/services/MembershipService.integration.test.ts` | Entire suite is describe.skip; the one test would assert only toBeDefined |  |
| 2 | money | 2 | `packages/renderer/src/services/MembershipService.ledger.test.ts` | Budget halt loop at $1.00 and pro-tier check largely repeat the budget file |  |
| 2 | money | 2 | `packages/renderer/src/services/MembershipService.ledger_alerts.test.ts` | Spend-then-block sequence repeats budget file; near-limit test has console.log only and no alert assertion |  |
| 2 | money | 5 | `packages/renderer/src/services/MembershipService.subscription.test.ts` | Duration gates repeat quota file; upgrade and feature-lock tests mostly check literal copy and flags |  |
| 2 | money | 25 | `packages/renderer/src/services/MembershipService.test.ts` | Mostly restates TIER_LIMITS constants and exact upgrade copy; a few boundary checks on duration |  |
| 1 | media | 7 | `packages/renderer/src/services/__tests__/HiggsfieldParity.integration.test.ts` | Entire suite is describe.skip; every case is inert and would assert only mock calls |  |
| 2 | agent | 19 | `packages/renderer/src/services/agent/AgentArchitecture.test.ts` | Mostly presence checks and mocked-LLM echoes; routing assertions only return what the mock was told to return. |  |
| 2 | agent | 6 | `packages/renderer/src/services/agent/AgentDefinitions.test.ts` | Restates agent ids, display names and tool-name lists from definitions; no behaviour exercised. |  |
| 1 | agent | 5 | `packages/renderer/src/services/agent/AgentIntegration.test.ts` | Entire suite is describe.skip; nothing runs, so it guards no regression. |  |
| 1 | agent | 2 | `packages/renderer/src/services/agent/AgentLoading.repro.test.ts` | Registry is fully mocked; asserts the mock's own fixture values come back. |  |
| 1 | agent | 4 | `packages/renderer/src/services/agent/EvolutionaryLoop.test.ts` | Tests an evolution function defined inside the test file; production code is never imported. |  |
| 1 | money | 2 | `packages/renderer/src/services/agent/FinanceIntegration.test.ts` | Entire suite is describe.skip, so nothing runs; would assert audit output if enabled. |  |
| 1 | agent | 5 | `packages/renderer/src/services/agent/ReflectionLoop.test.ts` | Metrics test asserts a literal fixture against its own range; other cases only check defaults and toBeDefined. |  |
| 2 | agent | 2 | `packages/renderer/src/services/agent/SchemaDiagnostic.test.ts` | Presence checks on BrandAgent required-parameter constants with console.log output; restates config. |  |
| 2 | agent | 2 | `packages/renderer/src/services/agent/SchemaLockTest.test.ts` | Asserts Object.isFrozen on schema arrays after a try-mutate; restates a freeze property, little behaviour. |  |
| 2 | agent | 15 | `packages/renderer/src/services/agent/__tests__/AgentCollaboration.stress.test.ts` | Re-runs the same validateHubAndSpoke matrix already in HubAndSpoke.test.ts; meta-tests just restate HUB_AGENT_ID and array length. |  |
| 2 | agent | 33 | `packages/renderer/src/services/agent/__tests__/AgentDelegation.test.ts` | Mostly repeats HubAndSpoke rules as workflow lists; timing assertions (under 500ms and 50ms) make it depend on machine speed. | ERROR_LEDGER.md |
| 1 | agent | 66 | `packages/renderer/src/services/agent/__tests__/AgentDomainCompetency.stress.test.ts` | Checks regexes against the scenario fixture's own strings and sanitizeTask passthrough; never invokes any agent, so it tests the test data. |  |
| 1 | agent | 3 | `packages/renderer/src/services/agent/__tests__/AgentExecutor.integration.test.ts` | Whole suite is describe.skip; the one live-model test would depend on network and quota if unskipped. | ERROR_LEDGER.md |
| 2 | data | 1 | `packages/renderer/src/services/agent/__tests__/AgentFirebaseIntegration.test.ts` | Asserts absence of mocked doc and setDoc calls on a deprecated no-op path; little real logic is exercised. | OPEN_ISSUES_V4.md |
| 2 | security | 34 | `packages/renderer/src/services/agent/__tests__/AgentGuardRails.stress.test.ts` | Checks the sanitizer wrapper and regexes on its own fixture strings; tool-boundary tests restate the TOOL_AUTHORIZATION config matrix. |  |
| 1 | agent | 31 | `packages/renderer/src/services/agent/__tests__/AgentRouting.stress.test.ts` | Mocks the router and never calls the service; assertions only check keyword counts in the test's own scenario strings. |  |
| 1 | distribution | 6 | `packages/renderer/src/services/agent/__tests__/DistributionAgent.integration.test.ts` | Entire suite is describe.skip, so it asserts nothing and runs nothing. |  |
| 2 | agent | 15 | `packages/renderer/src/services/agent/__tests__/FineTunedModel.validation.test.ts` | Mostly regex and count checks on the static endpoint registry and its project number; restates config rather than exercising routing behaviour. |  |
| 2 | ui | 35 | `packages/renderer/src/services/agent/__tests__/IndiiBranding.test.ts` | Asserts static branding strings and Object.isFrozen on constants; restates config copy, no logic. |  |
| 2 | agent | 3 | `packages/renderer/src/services/agent/__tests__/ProactiveAgent.test.ts` | Mocks AgentService and registry; mostly checks runAgent called with arguments; EventBus spy test is framework wiring. |  |
| 1 | agent | 2 | `packages/renderer/src/services/agent/a2a/A2A.integration.test.ts` | Entire describe is describe.skip, so nothing runs. |  |
| 1 | data | 1 | `packages/renderer/src/services/agent/benchmark_clearAllMemories.test.ts` | Benchmark asserts elapsed time is >= 0, which is always true; timing-based. |  |
| 2 | agent | 3 | `packages/renderer/src/services/agent/components/__tests__/AgentExecutor.test.ts` | Mostly asserts calls to mocked TraceService and agent mock; little real executor logic. |  |
| 2 | agent | 2 | `packages/renderer/src/services/agent/components/__tests__/SwarmStability.test.ts` | One mock-based propagation check; the recursion test has no assertions and is empty. |  |
| 2 | agent | 2 | `packages/renderer/src/services/agent/components/olderHistorySummary.test.ts` | Two checks on a trivial string-joining helper; minimal logic exercised. |  |
| 2 | agent | 7 | `packages/renderer/src/services/agent/definitions/BrandAgent.test.ts` | Mostly authorizedTools and schema presence; one error-path check without brand kit, other calls only mock. |  |
| 2 | agent | 4 | `packages/renderer/src/services/agent/definitions/CreativeAgent.test.ts` | Long lists of authorizedTools and functions presence checks against mocked tool modules; wiring only. |  |
| 1 | rights | 1 | `packages/renderer/src/services/agent/definitions/LegalRepro.test.ts` | Debug repro: logs and asserts the agent is defined; no behaviour checked. |  |
| 2 | distribution | 3 | `packages/renderer/src/services/agent/definitions/MarketingAgent.test.ts` | Metadata and tool-list presence checks against mocked tool modules; no behaviour exercised. |  |
| 1 | media | 3 | `packages/renderer/src/services/agent/definitions/MusicAgent.test.ts` | Only metadata and toBeDefined checks on functions and authorized tool names. |  |
| 2 | agent | 6 | `packages/renderer/src/services/agent/definitions/PublicistAgent.test.ts` | Mostly asserts mocked service calls and echoed mock responses; error-handling test has no assertion. | OPEN_ISSUES_V4.md |
| 1 | rights | 3 | `packages/renderer/src/services/agent/definitions/PublishingAgent.test.ts` | Asserts status and summary that the mocked AutonomousIntelligence itself returns; metadata checks only. |  |
| 2 | security | 4 | `packages/renderer/src/services/agent/definitions/SecurityAgent.test.ts` | Presence checks on authorized tool list; scan_content test only echoes the mocked generateText output. |  |
| 1 | distribution | 3 | `packages/renderer/src/services/agent/definitions/SocialAgent.test.ts` | Only toBeDefined and string-list presence checks on agent config and mocked tools. |  |
| 1 | media | 3 | `packages/renderer/src/services/agent/definitions/VideoAgent.test.ts` | Only toBeDefined and authorizedTools presence checks; no behaviour exercised. |  |
| 2 | agent | 1 | `packages/renderer/src/services/agent/evolution/HelixGeminiRealMutation.test.ts` | Mutation function is defined inside the test, so production mutation code is not exercised; asserts on the mocked AI reply. |  |
| 2 | data | 1 | `packages/renderer/src/services/agent/evolution/HelixSanity.test.ts` | Single bloat-rejection test that repeats HelixBloat almost exactly. |  |
| 2 | data | 1 | `packages/renderer/src/services/agent/evolution/HelixValidation.test.ts` | Single empty-prompt rejection test that repeats HelixEmptySoul with fewer assertions. |  |
| 2 | agent | 2 | `packages/renderer/src/services/agent/sdk/AgentSDK.test.ts` | Asserts the harness echoes the mocked model reply and that a mocked tool was called; mostly wiring with a console.log. |  |
| 2 | agent | 7 | `packages/renderer/src/services/agent/specialists/Agents.test.ts` | Mostly toHaveProperty presence checks on tool and agent registries; one verify_output test returns a mocked score. |  |
| 2 | agent | 1 | `packages/renderer/src/services/agent/specialists/GeneralistAgent.living-plan.test.ts` | Only checks tool declaration names exist and parameter keys are defined; no behaviour asserted. |  |
| 2 | agent | 20 | `packages/renderer/src/services/agent/specialists/GeneralistAgentRouting.test.ts` | Target agent is dictated by the mocked model reply; asserts the delegate mock received what the test arranged. |  |
| 1 | other | 1 | `packages/renderer/src/services/agent/specialists/debug-tools.test.ts` | Debug leftover: imports and initializes an agent, then asserts only that it is defined. |  |
| 2 | agent | 2 | `packages/renderer/src/services/agent/specialists/specialists.test.ts` | Registry presence and id checks; second test only checks tool names passed to a mocked model call. |  |
| 2 | agent | 8 | `packages/renderer/src/services/agent/specialists/specialists_tools.test.ts` | Only checks declaration names exist per agent; restates tool config with no behaviour asserted. |  |
| 1 | agent | 51 | `packages/renderer/src/services/agent/specialists/verification.test.ts` | Name and registration checks plus truthy response from a globally mocked model; proves the mock, not agent behaviour. |  |
| 1 | agent | 7 | `packages/renderer/src/services/agent/tools/AgentTools.integration.test.ts` | Entire suite is describe.skip; zero assertions run. |  |
| 2 | other | 3 | `packages/renderer/src/services/agent/tools/IdeaParking.test.ts` | Mostly restates constants (threshold 5, 24h cooldown) and an id prefix; little behaviour checked. |  |
| 2 | agent | 3 | `packages/renderer/src/services/agent/tools/SwarmToolsRoster.test.ts` | Mostly echoes a mocked store return; only the rejects-arguments case guards a real decision. |  |
| 2 | other | 4 | `packages/renderer/src/services/agent/tools/__tests__/AgentTools.test.ts` | Mostly echoes mocked AI/service returns; only the no-fabricated-route check has real signal. |  |
| 2 | data | 6 | `packages/renderer/src/services/agent/tools/__tests__/BigQueryTools.test.ts` | Asserts mocked httpsCallable receives arranged args and returns mocked rows; wiring only. |  |
| 2 | media | 8 | `packages/renderer/src/services/agent/tools/__tests__/BlenderTools.test.ts` | Mostly checks forwarding to a mocked BlenderService; small required-arg validation only. | OPEN_ISSUES_V4.md |
| 2 | ui | 7 | `packages/renderer/src/services/agent/tools/__tests__/BrandTools.test.ts` | Mostly asserts objectContaining over mocked AI responses; palette rejection for empty colors is the only real check. |  |
| 2 | ui | 6 | `packages/renderer/src/services/agent/tools/__tests__/CanvasEditTools.test.ts` | Store-mock call assertions for canvas tools; registration check is presence-only. |  |
| 1 | money | 5 | `packages/renderer/src/services/agent/tools/__tests__/FinanceTools.integration.test.ts` | Entire suite is describe.skip; no assertions run. |  |
| 2 | media | 3 | `packages/renderer/src/services/agent/tools/__tests__/FuseLikeness.test.ts` | Mostly asserts mocked LikenessFusionService echo; fail-closed index check is the only real guard. |  |
| 2 | agent | 2 | `packages/renderer/src/services/agent/tools/__tests__/KnowledgeTools.test.ts` | Asserts mocked RAG workflow passthrough; auth-required refusal is the only real check. |  |
| 1 | money | 12 | `packages/renderer/src/services/agent/tools/__tests__/MarketingTools.integration.test.ts` | Entire suite is describe.skip; no assertions run. |  |
| 2 | media | 4 | `packages/renderer/src/services/agent/tools/__tests__/NarrativeTools.test.ts` | Mostly wiring: mocked generator output echoed; entity-anchor check duplicates DirectorTools coverage. |  |
| 2 | ui | 5 | `packages/renderer/src/services/agent/tools/__tests__/NotificationTools.test.ts` | Mostly Notification API stub checks; persistence never asserted; empty-field rejects are thin. |  |
| 2 | agent | 1 | `packages/renderer/src/services/agent/tools/__tests__/SocialTools.test.ts` | Single test echoes a mocked AI response back; only the not-saved message string adds signal. |  |
| 1 | agent | 3 | `packages/renderer/src/services/agent/tools/__tests__/StandardGrammar.test.ts` | Each test asserts that mocked AI output is echoed back; the parse and header checks test the mock. |  |
| 2 | other | 2 | `packages/renderer/src/services/agent/tools/__tests__/WebResearchTools.test.ts` | Only passes mocked IPC success or failure through the tool wrapper; the blocking logic lives elsewhere. |  |
| 2 | data | 6 | `packages/renderer/src/services/analytics/AppleMusicService.test.ts` | Default null and disconnected checks are real, but the two pass-through tests only echo spied return values. |  |
| 1 | media | 9 | `packages/renderer/src/services/audio/DAWIntegrationService.test.ts` | Entire suite is describe.skip, so no assertion ever runs; the file is dead weight. |  |
| 2 | media | 4 | `packages/renderer/src/services/audio/FingerprintService.test.ts` | Duration-skip test asserts a hardcoded string, not the service; error-null and format checks rest on mocked crypto. |  |
| 2 | ui | 2 | `packages/renderer/src/services/commands/entryCommandSender.test.ts` | Tests a tiny id-to-display-name mapping; little regression signal. | OPEN_ISSUES_V4.md |
| 2 | ui | 3 | `packages/renderer/src/services/creative/assetPickRequest.test.ts` | Zustand setter round-trips for request and guard; restates store plumbing. |  |
| 2 | security | 1 | `packages/renderer/src/services/dashboard/projectTypeUtils.test.ts` | Single assertion that orgId passes through metadata mapping; thin for tenant isolation. |  |
| 2 | agent | 2 | `packages/renderer/src/services/directive/__tests__/DirectiveService.test.ts` | FirestoreService fully mocked; asserts defaults and returned list length, mostly wiring. |  |
| 1 | distribution | 3 | `packages/renderer/src/services/distribution/DeliveryService.integration.test.ts` | Entire suite is describe.skip, so it never runs and proves nothing |  |
| 2 | distribution | 2 | `packages/renderer/src/services/distribution/DeliveryService.test.ts` | Ingestion service fully mocked; asserts mock calls and that the mocked failure propagates |  |
| 1 | distribution | 2 | `packages/renderer/src/services/distribution/DeliveryServiceIntegration.test.ts` | Whole suite is describe.skip; same asset-copy scenarios as the other skipped integration file |  |
| 2 | distribution | 7 | `packages/renderer/src/services/distribution/DistributionService.integration.test.ts` | Mocked electronAPI IPC; checks pass-through of arranged return values, no real logic exercised |  |
| 2 | distribution | 4 | `packages/renderer/src/services/distribution/__tests__/ISRCService.test.ts` | Firestore and callable mocked; asserts the payload it passes and the mocked id returned |  |
| 2 | distribution | 1 | `packages/renderer/src/services/distribution/__tests__/SFTPDeliveryPipeline.test.ts` | Every electronAPI step mocked; asserts mock returns and forwarded call args, little real logic |  |
| 1 | distribution | 9 | `packages/renderer/src/services/distribution/adapters/DistributorContracts.test.ts` | Tests MSW handlers defined in the same file; never imports or exercises any adapter |  |
| 1 | distribution | 1 | `packages/renderer/src/services/distribution/proprietary-ingestion/DDEX_CLIP_Integration.test.ts` | Whole suite is describe.skip, so it never runs |  |
| 1 | distribution | 1 | `packages/renderer/src/services/distribution/proprietary-ingestion/DDEX_YouTube_Integration.test.ts` | Whole suite is describe.skip, so it never runs |  |
| 2 | distribution | 4 | `packages/renderer/src/services/distribution/proprietary-ingestion/IngestionNotificationDistribution.test.ts` | Two channel-type checks that repeat IngestionNotificationMapperDeals coverage; comments admit pre-implementation expectations |  |
| 1 | distribution | 10 | `packages/renderer/src/services/distribution/proprietary-ingestion/RINService.test.ts` | Asserts toBeDefined on a length and wraps real checks in an if that may never run |  |
| 2 | distribution | 13 | `packages/renderer/src/services/distribution/verify-adapters.test.ts` | Mostly connect not.toThrow and status checks on stubbed adapters; repeats verify-all-adapters |  |
| 2 | distribution | 12 | `packages/renderer/src/services/distribution/verify-all-adapters.test.ts` | Connect not.toThrow and per-adapter status on stubbed fetch and SFTP; overlaps verify-adapters |  |
| 2 | media | 6 | `packages/renderer/src/services/export/__tests__/PlatformRegistry.test.ts` | Mostly restates hardcoded platform pixel constants; only uniqueness check exercises any logic |  |
| 2 | money | 3 | `packages/renderer/src/services/finance/ReceiptOCRService.test.ts` | Mostly pins mocked AI call args and model name; FileReader-error no-AI-call check is the only real decision. |  |
| 2 | other | 3 | `packages/renderer/src/services/founders/FoundersService.test.ts` | Asserts Firestore doc paths and callable pass-through of returned data; little real logic. |  |
| 1 | media | 24 | `packages/renderer/src/services/image/__tests__/DJAxiomPowerUser.test.ts` | Most cases mutate and assert local test variables; only the resolution normalizer calls are real and duplicated elsewhere. |  |
| 2 | media | 2 | `packages/renderer/src/services/image/__tests__/LayoutAdaptationService.test.ts` | Checks outpaint output is defined and dimensions equal the preset constants; largely restates config. |  |
| 2 | media | 4 | `packages/renderer/src/services/image/__tests__/LensGeminiFlashPro.test.ts` | Checks model label passes through to a mocked callable; model forwarding already covered in ImageGenerationService. |  |
| 2 | media | 4 | `packages/renderer/src/services/image/editModel.test.ts` | Restates a label-to-config-constant mapping; tiny lookup with no real logic beyond the table. |  |
| 2 | agent | 7 | `packages/renderer/src/services/intelligence/__tests__/ChaosVerification.test.ts` | Most tests only assert their own mockRejectedValue or mocked route output; two real request-path checks. | ERROR_LEDGER.md |
| 2 | agent | 4 | `packages/renderer/src/services/intelligence/__tests__/LiveConversationService.test.ts` | Mostly asserts mocked voiceService and store setters were called; barge-in test only checks stopSpeaking mock invoked. |  |
| 2 | ui | 1 | `packages/renderer/src/services/intelligence/__tests__/QA_Visual.test.tsx` | ReactFlow fully mocked; checks node and edge counts that mirror the mocked input array, little real logic. | ERROR_LEDGER.md |
| 2 | agent | 1 | `packages/renderer/src/services/intelligence/context/Keeper_ContextIntegrity.repro.test.ts` | Weak length<1000000 sanity check; persistence assertion only checks mocked electronAPI is defined, a tautology. |  |
| 2 | agent | 1 | `packages/renderer/src/services/intelligence/context/Keeper_ContextIntegrity.test.ts` | Only checks absent truncation marker and loose length bound; comments promise anchor check that is never asserted. |  |
| 2 | data | 3 | `packages/renderer/src/services/intelligence/context/Keeper_Service_Persistence.test.ts` | Mostly checks mocked electronAPI was called with session shape; duplicate FirestoreService mock; update path covered by E2E. |  |
| 2 | rights | 6 | `packages/renderer/src/services/licensing/LicensingService.test.ts` | Mostly asserts mocked Firestore query and addDoc calls with arranged docs; few real decisions. |  |
| 2 | data | 5 | `packages/renderer/src/services/music/__tests__/MusicLibraryService.test.ts` | Mostly asserts mocked firestore calls arranged by the test; only the auth gate is real |  |
| 2 | ui | 7 | `packages/renderer/src/services/observability/CoreWebVitalsReporter.test.ts` | Status largely echoes input rating; threshold test restates constants |  |
| 2 | ui | 12 | `packages/renderer/src/services/observability/RealUserMonitoringService.test.ts` | Mostly toBeDefined and typeof checks; metrics test asserts nothing substantive |  |
| 2 | agent | 1 | `packages/renderer/src/services/persona/PersonaMeasurementRecorder.test.ts` | Single case asserts the arranged request reaches a mocked callable |  |
| 1 | other | 1 | `packages/renderer/src/services/publicist/PublicistService.test.ts` | Only asserts the service export is defined; no behaviour checked |  |
| 1 | other | 1 | `packages/renderer/src/services/rag/GeminiRetrievalService.test.ts` | Test body has no assertions and no call to the service; retry behaviour is untested |  |
| 2 | agent | 8 | `packages/renderer/src/services/rag/ragService.test.ts` | Mostly echoes mocked chat and generate return values; only fallback tag check is real |  |
| 2 | money | 3 | `packages/renderer/src/services/revenue/revenueSchema.test.ts` | Mostly restates zod schema defaults; only status enum rejection has minor signal |  |
| 2 | infra | 22 | `packages/renderer/src/services/scheduler/SchedulerClientService.test.ts` | Mostly asserts IPC mock called with args and returned payload; error-to-throw mapping is thin | OPEN_ISSUES_V4.md |
| 2 | security | 10 | `packages/renderer/src/services/security/BiometricService.test.ts` | Maps mocked WebAuthn promise results to booleans; largely echoes what the mock was told |  |
| 2 | security | 8 | `packages/renderer/src/services/security/CredentialService.test.ts` | Asserts delegation to mocked electronAPI and null/false passthrough; no real logic |  |
| 2 | security | 2 | `packages/renderer/src/services/security/E2EEncryption.generator.test.ts` | Fixture generator that writes files into python/tests on each run; one round-trip check, py-to-ts case silently skips |  |
| 2 | security | 2 | `packages/renderer/src/services/security/OrganizationAccessService.test.ts` | Asserts callable name, region and payload passthrough around mocked httpsCallable; no logic |  |
| 2 | ui | 3 | `packages/renderer/src/services/share/snapshotService.test.ts` | Canvas and Image fully mocked; checks mock call arguments and IPC gating only |  |
| 1 | other | 4 | `packages/renderer/src/services/social/SocialService.integration.test.ts` | Entire describe is describe.skip; asserts nothing that runs |  |
| 2 | data | 2 | `packages/renderer/src/services/storage/StorageMigrationService.test.ts` | Mocked IDB cursor chain; asserts uploadBytes and setDoc called with arguments the test arranged | OPEN_ISSUES_V4.md |
| 2 | money | 4 | `packages/renderer/src/services/subscription/subscriptionSchemas.test.ts` | Zod schema parse of valid and one invalid enum; mostly restates schema shape |  |
| 2 | ui | 1 | `packages/renderer/src/services/theme/DynamicThemeService.test.ts` | Single test equating two derived palettes to config constants; thin derivation coverage |  |
| 2 | other | 4 | `packages/renderer/src/services/touring/touringSchemas.test.ts` | Zod parse of valid shapes and one missing-field rejection; mostly restates schema |  |
| 2 | infra | 4 | `packages/renderer/src/services/utils/APIHealthService.test.ts` | Mocked Firestore and fetch; asserts status mapping of its own rejections, no real probe exercised. |  |
| 2 | media | 1 | `packages/renderer/src/services/video/AvatarGenerationService.test.ts` | Asserts two fixed rejection messages of an undeployed stub; no real behaviour exercised. |  |
| 2 | media | 3 | `packages/renderer/src/services/video/LensVeoAspectRatio.test.ts` | Checks prompt substrings sent to mocked callable; the 16:9 test never asserts the ratio itself. |  |
| 2 | media | 2 | `packages/renderer/src/services/video/LensVeoMultimodal.test.ts` | Asserts mocked upload and callable received arranged args; pass-through wiring only. |  |
| 2 | media | 9 | `packages/renderer/src/services/video/LensVeoValidation.test.ts` | Metadata and aspect-ratio asserts echo mock data back; only the MIME guard checks real service logic. |  |
| 1 | media | 1 | `packages/renderer/src/services/video/VeoIntegration.test.ts` | Whole suite is describe.skip; the only assertion would echo mocked metadata back. |  |
| 1 | media | 3 | `packages/renderer/src/services/video/VideoGenerationService.integration.test.ts` | Whole suite is describe.skip; would only echo mocked callable results if enabled. | OPEN_ISSUES_V4.md |
| 2 | media | 19 | `packages/renderer/src/services/video/VideoService.test.ts` | Mostly asserts arranged args reached mocked AI calls; fallback prompt and key de-dupe are the only real logic. |  |
| 2 | media | 5 | `packages/renderer/src/services/video/__tests__/LensVideoVerification.test.ts` | Metadata asserts echo mocked Firestore data; safety and timeout cases duplicate the Veo pipeline file. |  |
| 2 | media | 1 | `packages/renderer/src/services/video/__tests__/ParallelRenderOrchestrator.test.ts` | Single assertion on a stub returning a fixed unsupported receipt; no real orchestration exercised. |  |
| 1 | media | 12 | `packages/renderer/src/services/video/__tests__/VideoDistributorIntegration.test.ts` | Whole file is describe.skip; every test is disabled, so it guards nothing. | ERROR_LEDGER.md |
| 2 | ui | 7 | `packages/renderer/src/test/3d-components.test.tsx` | Most cases are render-without-crash or toBeDefined; keyboard Enter/Space and tabindex checks carry some signal. |  |
| 2 | ui | 8 | `packages/renderer/src/test/buttonActionAudit.test.tsx` | Click-to-callback wiring over mocked store and children; asserts mock invocations, little logic. |  |
| 1 | infra | 1 | `packages/renderer/src/test/env.diagnostic.test.ts` | Logs environment variables and checks MODE is a non-empty string; no product behaviour. |  |
| 1 | agent | 4 | `packages/renderer/src/test/harness-datasets.test.ts` | Deficit checks use count < 0, which never fires; remaining asserts are >= 0 tautologies. |  |
| 2 | ui | 2 | `packages/renderer/src/tests/RouterContext.test.tsx` | Smoke mount of App with nearly all modules mocked; only checks no router error appears. | ERROR_LEDGER.md, OPEN_ISSUES_V4.md |
| 2 | ui | 2 | `packages/renderer/src/utils/homeModule.test.ts` | Path-to-module lookup table; asserts constants with little logic. |  |
| 2 | ui | 2 | `packages/renderer/src/utils/scrollModuleScroller.test.ts` | Sets scrollTop via a stubbed scrollTo sink; trivial DOM wiring check. |  |

## Tier B

| Score | Area | Cases | File | Reviewer note | Cited in |
|---|---|---|---|---|---|
| 3 | ui | 4 | `packages/admin-dashboard/src/components/modules/EmailManager.test.tsx` | Draft-approve 409 error path is real; empty state and alias table are static rendering checks. |  |
| 3 | infra | 4 | `packages/admin-dashboard/src/components/modules/NexusMonitor.test.tsx` | Badge derivation from DNS records is real; log rendering and 500 case are shallow static checks. |  |
| 3 | ui | 7 | `packages/admin-dashboard/src/components/modules/WaitlistPanel.test.tsx` | Confirm-gated invite and milestone payloads pinned; most other cases check rendered static text. |  |
| 3 | data | 2 | `packages/admin-dashboard/src/lib/benchmarkAdmin.test.ts` | Real shape validator rejecting metric without sample size; callable name assertions are wiring. |  |
| 3 | media | 7 | `packages/firebase/src/__tests__/url_replacement.test.ts` | Pure URL conversion with real asserts; the fallback case can pass without asserting anything. |  |
| 3 | data | 1 | `packages/firebase/src/account/userKeyedRootDocuments.test.ts` | Pins one account-deletion path list via real function; single exact-list assertion. |  |
| 3 | agent | 20 | `packages/firebase/src/functions/agent/manageSemanticMemory.test.ts` | Input validation checks are real; search and write paths mostly assert mock-returned vectors and call args. |  |
| 3 | data | 3 | `packages/firebase/src/functions/audit/triggers.test.ts` | Small event builder: checks fan-out names and completeness gating; little logic beyond that. |  |
| 3 | media | 6 | `packages/firebase/src/functions/creative/omniResponseFormat.test.ts` | Pure request-shape builder; checks edits drop framing and duration, otherwise restates a mapping. |  |
| 3 | media | 2 | `packages/firebase/src/functions/creative/videoJobOrchestrator.test.ts` | Race test depends on a mocked claim sequence; only the type and status filter pins real logic. |  |
| 3 | media | 6 | `packages/firebase/src/functions/ingestion/onWhiteGloveAssetUploaded.test.ts` | Path parsing and status transitions are real; Vertex and storage fully mocked, and the first test is only a negative path check. |  |
| 3 | agent | 3 | `packages/firebase/src/functions/knowledge/chunker.test.ts` | Checks ordinals, page numbers and hash length; never verifies overlap or boundaries, only that chunks exist and differ. |  |
| 3 | distribution | 3 | `packages/firebase/src/functions/orchestration/inngestDistributionFailure.test.ts` | Failure settlement writes status and error to the right path and skips missing ids; onFailure check is presence only. |  |
| 3 | agent | 4 | `packages/firebase/src/functions/persona/recordPersonaResponseMeasurement.test.ts` | Real validation of extra fields and fader ranges; measurement dispatch and control tagging asserted via injected mocks. |  |
| 3 | other | 2 | `packages/firebase/src/functions/remote/mobilePushNotifications.test.ts` | Small pure selector with exact outputs; covers silence on progress and no artifact URL leak, little else. |  |
| 3 | media | 7 | `packages/firebase/src/functions/video/retrySessionProxyJob.test.ts` | Input validation is real, but the retry path is mostly wiring checks on a mocked dispatcher. |  |
| 3 | media | 11 | `packages/firebase/src/lib/image.test.ts` | Real schema normalization and selector rejection, but prompt tests mostly check literal substrings of instruction text. |  |
| 3 | ui | 2 | `packages/firebase/src/mcp/tools/__tests__/fetchBrandKit.test.ts` | Mostly maps mocked Firestore doc into payload shape; only the cross-user denial pins a real decision. |  |
| 3 | agent | 53 | `packages/firebase/src/relay/agentPrompts.test.ts` | Parity guard against canonical head IDs is useful, but most tests only check prompt strings are present. |  |
| 3 | distribution | 4 | `packages/firebase/src/social/instagramMessaging.test.ts` | Checks required-field validation and outbound Graph request shape; fetch and token are mocked, no gate coverage. |  |
| 3 | other | 7 | `packages/firebase/src/stripe/webhookHandler.sale-conversion.test.ts` | Marketing conversion emission: skips missing userId or zero amount, currency default. Analytics only, not money state. |  |
| 3 | ui | 2 | `packages/landing/src/components/AgentGrid.test.tsx` | Pins no-autoplay rule and tab-driven clip and caption switching; much is static DOM attribute presence. |  |
| 3 | ui | 3 | `packages/landing/src/components/sections/NowWhatSection.test.tsx` | Stepper interaction and share-URL clipboard copy plus Passport entry link stability; mostly DOM presence checks. |  |
| 3 | ui | 10 | `packages/landing/src/page.preservation.test.tsx` | Mostly copy-presence tripwires; some billing toggle price checks and checkout-closed guard add real signal. |  |
| 3 | media | 3 | `packages/main/src/services/ElectronRenderService.test.ts` | Routing between direct FFmpeg and compiler path; adapter, probe and compiler fully mocked. |  |
| 3 | agent | 2 | `packages/main/src/services/FoundationalSkillService.test.ts` | Checks spawn args and that content and paths stay out of logs; narrow log-hygiene focus. |  |
| 3 | data | 4 | `packages/main/src/services/HistoryStore.test.ts` | Real disk persistence and delete, but electron-store is replaced by a hand-rolled in-test fake. |  |
| 3 | media | 6 | `packages/main/src/services/RawConverterService.test.ts` | Mixed: log hygiene, cancel/kill, disk-space guard and fallback metadata; spawn and fs mocked. |  |
| 3 | agent | 6 | `packages/main/src/services/mcp/MCPClientService.test.ts` | Real child-process stdio protocol wiring; mostly connect/disconnect state checks and SDK behaviour. |  |
| 3 | media | 10 | `packages/mcp-server-local/src/blender/__tests__/blender.test.ts` | Real progress-line parsing, but template count and env-path checks are constants; live socket test to fixed port. |  |
| 3 | ui | 8 | `packages/renderer/src/components/PWAInstallPrompt.test.tsx` | Checks 7-day dismissal window and haptic calls, but mocks all mobile utils and motion. |  |
| 3 | ui | 1 | `packages/renderer/src/components/kokonutui/file-upload.interaction.test.tsx` | Drives a simulated upload with fake timers; checks progress text and success callback, fake upload path. |  |
| 3 | ui | 10 | `packages/renderer/src/components/kokonutui/file-upload.test.tsx` | Real selection callback and size validation message; much of file is text presence and attribute checks. |  |
| 3 | ui | 2 | `packages/renderer/src/components/layout/DepartmentJourneyBar.test.tsx` | Judge mocked; checks routing of clicks to tab targets and menu presence, little else. |  |
| 3 | ui | 6 | `packages/renderer/src/components/layout/DynamicModuleContainer.test.tsx` | Layout priority rules asserted on outputs; component tests only check rendered label text. |  |
| 3 | ui | 7 | `packages/renderer/src/components/motion-primitives/animated-number.test.tsx` | Checks number formatting, sr-only announcement and NaN fallback in a UI primitive; modest real logic. |  |
| 3 | ui | 4 | `packages/renderer/src/components/project/ResourceTree.a11y.test.tsx` | Enter key toggles folder and selects node is real; rest is axe and aria presence checks. |  |
| 3 | data | 1 | `packages/renderer/src/components/project/ResourceTree.test.tsx` | Drop upload path and file node metadata asserted; storage and store are mocked, mostly wiring. |  |
| 3 | ui | 3 | `packages/renderer/src/components/share/CelebrationMoment.test.tsx` | Asserts promise outcomes, persisted sound flag and routing; ShareSheet and store mocked. |  |
| 3 | ui | 7 | `packages/renderer/src/components/ui/ThreeDButton.test.tsx` | Mix: real click and submit guards and type default, but many checks on Tailwind class names. |  |
| 3 | ui | 3 | `packages/renderer/src/components/ui/ThreeDCard.a11y.test.tsx` | Axe scan plus keyboard Enter/Space activation; overlaps the interaction file's button-role and keyboard checks. |  |
| 3 | ui | 5 | `packages/renderer/src/components/ui/ThreeDCard.test.tsx` | Pins nested button not bubbling to card click; rest repeats role checks and checks one CSS unit string. |  |
| 3 | ui | 2 | `packages/renderer/src/components/ui/button.interaction.test.tsx` | asChild disabled/loading blocks child click handlers is real; the lifecycle test exercises a local test component. |  |
| 3 | ui | 5 | `packages/renderer/src/components/ui/prompt-input.a11y.test.tsx` | Axe label checks plus keyboard tab focus; tooltip aria-name test repeats the actions file. |  |
| 3 | ui | 1 | `packages/renderer/src/components/ui/prompt-input.perf.test.tsx` | Guards a render-count optimization, but relies on mocking Tooltip and counting spy calls. |  |
| 3 | ui | 5 | `packages/renderer/src/components/ui/slider.a11y.test.tsx` | Form reset restoring default and onValueChange emission are real; axe and focus checks are presence-level. |  |
| 3 | ui | 1 | `packages/renderer/src/components/ui/tooltip.keyboard.test.tsx` | Single keyboard focus-open and Escape-dismiss check on a disabled-action tooltip; mostly library behaviour. |  |
| 3 | infra | 1 | `packages/renderer/src/config/env.test.ts` | Single env-priority check plus a hardcoded-key sentinel; thin, relies on module re-import. |  |
| 3 | infra | 26 | `packages/renderer/src/config/featureFlags.test.ts` | Real override, subscribe and dedupe logic, but many tests restate default flag values and key names. |  |
| 3 | agent | 13 | `packages/renderer/src/config/typesafeJudgments.ambientEvidence.test.ts` | Heuristic keyword checks plus confidence-rejection pattern repeated from adMatrix; provenance-focused, thinner. |  |
| 3 | agent | 14 | `packages/renderer/src/config/typesafeJudgments.creativeProvenance.test.ts` | Inherited-key rejection is a real guard; confidence-fallback pattern repeats ambientEvidence and file is provenance-only. |  |
| 3 | ui | 6 | `packages/renderer/src/core/components/ConversationHistoryList.test.tsx` | Real component render with mocked store: aria state, active marking and click handler; axe and aria checks add little. |  |
| 3 | ui | 1 | `packages/renderer/src/core/components/ShareTargetHandler.test.tsx` | Checks ordering: draft filled then IndexedDB entry deleted; single flow, idb and store mocked |  |
| 3 | ui | 2 | `packages/renderer/src/core/components/auth/authContextNotice.test.ts` | Pure function; pins path and hash gating for split-sheet signing notice, but tiny surface |  |
| 3 | ui | 3 | `packages/renderer/src/core/components/chat/CodeBlock.test.tsx` | Asserts clipboard receives exact code and feedback resets after timer; plus a single axe check |  |
| 3 | agent | 4 | `packages/renderer/src/core/components/chat/annotator/DocumentAnnotator.test.tsx` | Checks apply stays disabled until instruction and that tool call args are sent; pdf mocked |  |
| 3 | agent | 1 | `packages/renderer/src/core/components/right-panel/MarketingPanel.test.tsx` | Single test pinning no success toast on incomplete workflow; service and toast mocked |  |
| 3 | ui | 4 | `packages/renderer/src/core/components/sidebar/ProjectList.test.tsx` | Keyboard focus and archive-then-switch logic checked; store and sync mocked, much is focus wiring |  |
| 3 | ui | 2 | `packages/renderer/src/core/components/ui/OptimizedImage.test.tsx` | Checks fallback src swap and load/error class state on one small component |  |
| 3 | infra | 2 | `packages/renderer/src/core/config/EndpointService.test.ts` | Pins prod and emulator URL shapes; second test mutates shared env object so order matters |  |
| 3 | ui | 2 | `packages/renderer/src/core/presentMode.test.ts` | Small keyboard-toggle logic with input-focus and modifier exclusions; little else |  |
| 3 | ui | 7 | `packages/renderer/src/core/store/slices/__tests__/agentCanvasSlice.test.ts` | Real push, remove, clear and toggle state on a slice; simple CRUD with little edge logic |  |
| 3 | agent | 6 | `packages/renderer/src/core/store/slices/__tests__/agentOrchestrationSlice.test.ts` | Snapshot-to-state mapping and missing-doc clearing checked; Firestore and subscriptions mocked, doc path asserted |  |
| 3 | media | 4 | `packages/renderer/src/core/store/slices/__tests__/audioIntelligenceSlice.test.ts` | Cache invalidate, update and clear are real; the first test just reads back a value it wrote itself. |  |
| 3 | agent | 3 | `packages/renderer/src/core/store/slices/agentSlice.agents.test.ts` | Load, error and filter behaviour of agent list; registry mocked, schema filter is the only real check. |  |
| 3 | media | 9 | `packages/renderer/src/core/store/slices/creative/__tests__/creativeHandoffSlice.test.ts` | Asset-role validation is real; other tests only assert setState or setViewMode was called. |  |
| 3 | data | 5 | `packages/renderer/src/core/store/slices/fileSystemSlice.test.ts` | Checks user-facing error toasts on failed delete, move and rename; restore-on-failure is claimed but not asserted. |  |
| 3 | media | 4 | `packages/renderer/src/features/audio/AudioFidelityFeature.test.ts` | Input validation and error mapping are real; success path mostly asserts arguments passed to a mocked supervisor. |  |
| 3 | data | 4 | `packages/renderer/src/hooks/__tests__/useTrack.test.ts` | Hook subscribe, null-fingerprint skip, error and unmount cleanup; mostly checks mocked subscription wiring. |  |
| 3 | ui | 3 | `packages/renderer/src/hooks/use-auto-resize-textarea.test.tsx` | Checks textarea height on resize with debounce and maxHeight cap; small UI behaviour, fake timers. |  |
| 3 | ui | 3 | `packages/renderer/src/hooks/useSurfaceIcon.test.ts` | Swaps favicon, manifest and touch icon for remote surface and restores them; DOM link checks only. |  |
| 3 | ui | 5 | `packages/renderer/src/hooks/useWorkspaceLayout.test.ts` | Breakpoint threshold mapping for one pure function; small but real boundary assertions. |  |
| 3 | ui | 7 | `packages/renderer/src/hooks/workspaceSnapshotNavigation.test.ts` | Small pure path filter plus a source-text regex scan of useWorkspaceSync.ts; the regex check is brittle. |  |
| 3 | ui | 17 | `packages/renderer/src/lib/mobile.test.ts` | Haptic tests mostly restate a constant pattern table; UA and standalone detection is thin wiring. |  |
| 3 | agent | 2 | `packages/renderer/src/modules/agent/components/AgentDashboard.interaction.test.tsx` | Checks scan progress streaming and venue add/reset via mocked store and service; uses real setTimeout sleeps. |  |
| 3 | ui | 4 | `packages/renderer/src/modules/agent/components/ScoutControls.test.tsx` | Disabled-while-scanning and spam-click guard on a presentational control; shallow behaviour. |  |
| 3 | ui | 9 | `packages/renderer/src/modules/boardroom/components/BoardroomAssetStrip.test.tsx` | Preview focus trap, explicit-only Studio handoff and export actions; store and download mocked. |  |
| 3 | agent | 7 | `packages/renderer/src/modules/boardroom/components/BoardroomJourney.test.tsx` | Fake-timer debounce and skip-when-idle logic is real; most other tests check popover presence and wiring. |  |
| 3 | agent | 4 | `packages/renderer/src/modules/boardroom/components/BoardroomStarterCards.test.tsx` | Pins not overwriting a user draft and seating agents; other tests check static card text. |  |
| 3 | media | 2 | `packages/renderer/src/modules/boardroom/components/boardroomAttachmentDataUri.test.ts` | Memoizes data-URI build and passes existing URIs through; small pure helper with real assertions. |  |
| 3 | media | 3 | `packages/renderer/src/modules/creative/components/AutonomousLab.test.tsx` | Real gate preventing Director Mode on an unsynced trajectory; other tests are presence and enabled checks. |  |
| 3 | ui | 5 | `packages/renderer/src/modules/creative/components/BrandAssetsDrawer.test.tsx` | Store fully mocked; mostly click-to-mock checks, one useful check that brand kit is not written. |  |
| 3 | ui | 14 | `packages/renderer/src/modules/creative/components/CreativeNavbar.test.tsx` | Real nav back/forward disable logic and PLP toggles, mixed with many presence and title checks. |  |
| 3 | media | 5 | `packages/renderer/src/modules/creative/components/FreeMiniCampaignModal.test.tsx` | Services mocked; checks step gating and delete choice, but much is wiring to mock returns. |  |
| 3 | ui | 3 | `packages/renderer/src/modules/creative/components/__tests__/BrandPromptAdditivesMenu.test.tsx` | Real store and tracker: usage counts and judge input checked; menu clicks otherwise wiring. |  |
| 3 | media | 1 | `packages/renderer/src/modules/creative/components/__tests__/EditDefinitionsPanel.test.tsx` | Real select-to-base64-to-reference flow; fetch mocked at I/O boundary, single happy path. |  |
| 3 | ui | 4 | `packages/renderer/src/modules/creative/components/__tests__/IntelligencePromptBuilder.test.tsx` | Service and tracker mocked; checks tag routing, improve call args and disabled state, plus pill presence. |  |
| 3 | ui | 7 | `packages/renderer/src/modules/creative/components/whisk/__tests__/WhiskDropZone.test.tsx` | Mocked store and services; asserts quota fallback still adds image, plus wiring for add, toggle and remove. |  |
| 3 | media | 5 | `packages/renderer/src/modules/creative/services/CanvasOperationsService.test.ts` | Real crop and dimension arithmetic on export, but one test only restates a serialization constant and others check fake canvas calls. |  |
| 3 | media | 11 | `packages/renderer/src/modules/creative/video/OmniWorkflow.test.tsx` | Checks real payload construction and routing, but store, Firebase and cost service are mocked; several presence-only checks. |  |
| 3 | media | 2 | `packages/renderer/src/modules/creative/video/TheDirector.test.tsx` | Real store add/move/remove checks with delta baselines, including track deletion cascading to its clips. |  |
| 3 | media | 3 | `packages/renderer/src/modules/creative/video/VideoWorkflow.pulse-error.test.tsx` | Pins error-to-message mapping and failed status; rest re-renders mocked store state and checks text. |  |
| 3 | media | 1 | `packages/renderer/src/modules/creative/video/VideoWorkflow.pulse.test.tsx` | Walks status transitions and history write via mocked store; much is re-render presence checks. |  |
| 3 | ui | 4 | `packages/renderer/src/modules/creative/video/components/DailiesStrip.interaction.test.tsx` | Real component filtering, count header, selection and drag-start callbacks; mocked item data only. |  |
| 3 | ui | 4 | `packages/renderer/src/modules/creative/video/components/DailyItem.a11y.test.tsx` | Real axe scan plus keyboard Enter/Space selection and aria-pressed states; duplicates keyboard check in DailyItem.test. |  |
| 3 | ui | 7 | `packages/renderer/src/modules/creative/video/components/DailyItem.utils.test.ts` | Pure memo comparator checks; catches stale selection or duration re-render bugs but low stakes. |  |
| 3 | ui | 5 | `packages/renderer/src/modules/creative/video/editor/VideoPopout.guidance.test.tsx` | Checks guidance line appears only for actionable judgments and clears on new error; judge mocked. |  |
| 3 | media | 5 | `packages/renderer/src/modules/creative/video/editor/VideoPopout.test.tsx` | Checks BroadcastChannel sync, project/artifact apply, and frame-to-seconds seek at 30fps; contains a leftover debug throw. |  |
| 3 | media | 5 | `packages/renderer/src/modules/creative/video/editor/components/AudioWaveform.test.tsx` | Real trim and resample bar-height math, but one test relies on a 100ms sleep and a misleading comment. |  |
| 3 | ui | 5 | `packages/renderer/src/modules/creative/video/editor/components/ContentSection.test.tsx` | Checks text and speed control patches including clamp bounds; other checks are field-to-patch wiring. |  |
| 3 | ui | 6 | `packages/renderer/src/modules/creative/video/editor/components/Playhead.test.tsx` | Pins pixel position arithmetic against zoom and offset; pure layout math with low stakes. |  |
| 3 | ui | 11 | `packages/renderer/src/modules/creative/video/editor/components/TimelineTimecode.test.tsx` | Pure timecode formatter edge cases, including negative and NaN input; low-stakes display logic. |  |
| 3 | ui | 16 | `packages/renderer/src/modules/creative/video/editor/components/TimelineTrack.test.tsx` | Pins locked-track and first/last reorder bounds; most other checks are button presence and class names. |  |
| 3 | media | 5 | `packages/renderer/src/modules/creative/video/editor/components/VideoChunkSlicerCard.test.tsx` | Real segmenting and keep/discard labelling, but the quality judge is mocked and much is text presence. |  |
| 3 | ui | 11 | `packages/renderer/src/modules/creative/video/editor/components/VideoTimeline.test.tsx` | Real keyframe add/remove/easing and snap-guide pixel math, mixed with presence checks and aria-pressed checks. |  |
| 3 | media | 27 | `packages/renderer/src/modules/creative/video/store/milestone1.stress.test.ts` | Real store checks, but largely repeats adversarial, undoRedo and splitDuplicate coverage of duplicate, split, keyframe and drag. |  |
| 3 | media | 24 | `packages/renderer/src/modules/creative/video/store/videoEditorStore.test.ts` | Mix of real settings clamping and track/keyframe actions; transient undo tests repeat the undoRedo file, many presence-style checks. |  |
| 3 | media | 8 | `packages/renderer/src/modules/creative/video/videoSchemas.test.ts` | Zod bounds for duration, fps and ingredients plus frame math; mostly schema-library behaviour with a few real limits. |  |
| 3 | ui | 13 | `packages/renderer/src/modules/dashboard/components/CustomDashboardWidgets.consolidation.test.tsx` | Real widget migration and localStorage loading logic; most rendering checks are mock-driven text presence, approval parts repeat approvals file. |  |
| 3 | ui | 8 | `packages/renderer/src/modules/dashboard/components/EmptyState.test.tsx` | Wiring and button-click checks; gate approve/deny tests repeat the banner file, but saved-workflow load is real. |  |
| 3 | ui | 2 | `packages/renderer/src/modules/dashboard/components/NewProjectModal.pulse.test.tsx` | Asserts loading state, error alert and dialog staying open on failure; overlaps the other modal file. |  |
| 3 | ui | 3 | `packages/renderer/src/modules/dashboard/components/PlatformCard.test.tsx` | Guards against fabricated metrics and checks store-driven display; rest is formatting and navigation click. |  |
| 3 | ui | 4 | `packages/renderer/src/modules/dashboard/components/SalesAnalytics.test.tsx` | Covers loading, error and retry state transitions; value assertions only echo mocked formatted strings. |  |
| 3 | ui | 5 | `packages/renderer/src/modules/debug/BugReportDialog.test.tsx` | Checks submitted payload and agent handoff; error test asserts a success message after rejection, weakening it. |  |
| 3 | ui | 4 | `packages/renderer/src/modules/devops/components/__tests__/ErrorReportsPanel.test.tsx` | Covers list render, empty state, status transition and verbatim callable error; service mocked, UI-level. |  |
| 3 | distribution | 4 | `packages/renderer/src/modules/distribution/components/FastPathSongIngestionCard.test.tsx` | Checks filename title cleaning and onComplete payload; ignores non-audio; much is presence and drop wiring. |  |
| 3 | distribution | 5 | `packages/renderer/src/modules/distribution/components/__tests__/QCVisualizer.test.tsx` | Desktop-only gating and run/reset state are real; failure assertions use loose text matches. |  |
| 3 | other | 1 | `packages/renderer/src/modules/distribution/services/DistributionArtistContext.test.ts` | Single test mapping profile goals and distributor to known fields; real output, but very thin coverage. |  |
| 3 | ui | 11 | `packages/renderer/src/modules/files/FileDashboard.test.tsx` | Covers empty, error-retry, loading and search-clear states; NavItem and DetailRow checks are presence only. |  |
| 3 | media | 3 | `packages/renderer/src/modules/files/components/StorageMedia.test.tsx` | Pins gs:// locator resolution before src and icon fallback; resolver is mocked, file itself says structural only. |  |
| 3 | ui | 4 | `packages/renderer/src/modules/founders/FoundersRecognition.test.tsx` | Pins owner-only share button and name fallback matching; rest is rendering with ShareSheet mocked. |  |
| 3 | ui | 7 | `packages/renderer/src/modules/marketing/components/CampaignCard.test.tsx` | Real select-on-click and key handling plus progress percent; much is aria and class presence. |  |
| 3 | ui | 2 | `packages/renderer/src/modules/marketing/components/EditableCopyModal.test.tsx` | Checks AI result applies to draft only and saves on explicit click; empty-draft disable. Small file. |  |
| 3 | ui | 2 | `packages/renderer/src/modules/marketing/components/MarketingSidebar.test.tsx` | Group expand and tab-change wiring real; first test only asserts absence of stub text. |  |
| 3 | ui | 2 | `packages/renderer/src/modules/marketing/components/brand-manager/ReleasePanel.test.tsx` | Payload check is real; failure-no-toast test checks after a single microtask, weak. |  |
| 3 | data | 3 | `packages/renderer/src/modules/marketing/components/brandPersistence.test.ts` | Thin Firestore wrapper; checks user-facing failure message and no-user guard, mostly wiring. |  |
| 3 | ui | 11 | `packages/renderer/src/modules/merchandise/MerchDesigner.a11y.test.tsx` | Focus-restore and panel-state test is real; most other tests are aria presence checks. |  |
| 3 | ui | 4 | `packages/renderer/src/modules/merchandise/MerchStudio.test.tsx` | Routing transitions and unknown-subpath redirect checked via URL; components stubbed. |  |
| 3 | ui | 1 | `packages/renderer/src/modules/merchandise/components/KeyboardShortcuts.test.tsx` | Focus-on-open and trigger-restore checks; single small a11y behaviour test. |  |
| 3 | ui | 1 | `packages/renderer/src/modules/merchandise/components/LayersPanel.text-editing.test.tsx` | Checks text commits on blur and restored font value; callback-argument assertions on one component. |  |
| 3 | data | 4 | `packages/renderer/src/modules/merchandise/types.test.ts` | Zod enum and URL rejection checked; success-path parse tests are trivial. |  |
| 3 | ui | 5 | `packages/renderer/src/modules/mobile-remote/components/CommandPad.test.tsx` | Mostly asserts mock calls with arranged args; unpaired-disable and null-result alerts are real. |  |
| 3 | ui | 4 | `packages/renderer/src/modules/mobile-remote/components/SettingsView.test.tsx` | Failed settings write reverts toggle and alerts; Jev hint checks are presence-level. |  |
| 3 | media | 5 | `packages/renderer/src/modules/mobile-remote/components/StreamView.test.tsx` | Checks track availability gating and vault error retry; heading-level check is a/11y presence assertion. |  |
| 3 | ui | 10 | `packages/renderer/src/modules/mobile-remote/components/StudioWorkView.test.tsx` | Checks flyer request contract and failed-download handling, but many tests are wiring and static text presence. |  |
| 3 | ui | 9 | `packages/renderer/src/modules/notes/components/__tests__/QuickNotesDrawer.test.tsx` | Real dialog stacking and focus containment behaviour; but store mocked and several tests are presence checks. |  |
| 3 | media | 4 | `packages/renderer/src/modules/onboarding/components/WhiteGloveIngestionHub.test.tsx` | Checks BPM/key formatting, archive counts, and error and empty states; mostly rendered-text assertions over mocked feed. |  |
| 3 | ui | 7 | `packages/renderer/src/modules/project-canvas/__tests__/ProjectCanvas.test.tsx` | Real store updates for select, remove placement, zoom, add card; but many render-presence assertions. |  |
| 3 | other | 7 | `packages/renderer/src/modules/project-canvas/__tests__/canvasWebRTC.test.ts` | Glare and no-Firestore-on-cursor rules pinned, but RTC is mocked and relies on real 10ms timeouts. |  |
| 3 | data | 5 | `packages/renderer/src/modules/publicist/publicistSchema.test.ts` | Zod defaults and enum rejection for campaign, contact and stats; thin validator checks. |  |
| 3 | distribution | 3 | `packages/renderer/src/modules/registration/components/SocietyDeliveryPanel.test.tsx` | Pins transmit gating and single-batch send, but rightsOperation is mocked with arranged responses; file self-labels structural. |  |
| 3 | data | 2 | `packages/renderer/src/modules/registration/services/RegistrationPersistence.test.ts` | Two tests on persistOrgRecord boolean result with setDoc mocked; thin, though the false-on-failure contract is real. |  |
| 3 | ui | 5 | `packages/renderer/src/modules/select-org/SelectOrg.test.tsx` | Interaction test pins create-then-select order with mocked service; rest is static text checks. |  |
| 3 | ui | 2 | `packages/renderer/src/modules/settings/SettingsNavigation.test.ts` | Small real parser: unknown section falls back to profile; event notifies mounted panel. Tiny file. |  |
| 3 | agent | 7 | `packages/renderer/src/modules/settings/settings-panel/PersonaFadersSection.test.tsx` | Checks slider value reaches save repository, reset and batch sync counts; much is label presence. |  |
| 3 | ui | 1 | `packages/renderer/src/modules/social/components/SocialAnalyticsDashboard.test.tsx` | Maps arranged sync results to live/cached/not-connected labels and counts; sync service mocked, labels mostly static. |  |
| 3 | ui | 10 | `packages/renderer/src/modules/social/socialSchemas.test.ts` | Zod schema tests: enum acceptance, URL and copy-length rejection, defaults and time coercion; partly library behaviour. |  |
| 3 | data | 1 | `packages/renderer/src/modules/touring/components/DaySheetModal.test.tsx` | Single test: promoter email reaches onSave contacts payload; one case, rest of modal untested. |  |
| 3 | ui | 6 | `packages/renderer/src/modules/touring/components/SetlistAnalytics.test.tsx` | Form wiring with mocked service; real auth gate and error surfacing, but mostly checks mock calls and static text |  |
| 3 | ui | 3 | `packages/renderer/src/modules/touring/components/TourRouteOptimizer.test.tsx` | Real optimize/save flow with hook mocked; checks no revenue or reach fields and failure toast, much static text |  |
| 3 | data | 4 | `packages/renderer/src/services/LegacyOrgMigrationService.test.ts` | Checks org rewrite on two docs and failure swallowing; single-page, SDK fully mocked |  |
| 3 | media | 2 | `packages/renderer/src/services/WhiskService.video.test.ts` | Prompt assertions are toContain checks; preset lookup tested against test-supplied mock presets |  |
| 3 | ui | 7 | `packages/renderer/src/services/agent/AgentVisualIdentity.test.ts` | WCAG contrast and frozen-token checks are real, but most cases pin static roster labels and display names. |  |
| 3 | agent | 2 | `packages/renderer/src/services/agent/__tests__/AgentCollaboration.test.ts` | Drives BaseAgent tool loop with mocked model; checks runAgent call args and consult_experts result aggregation, mostly wiring around mocked specialists. |  |
| 3 | agent | 2 | `packages/renderer/src/services/agent/__tests__/AgentRegistry.test.ts` | Checks lazy loader runs only on first getAsync and caches the instance; small surface with little branching logic. |  |
| 3 | agent | 48 | `packages/renderer/src/services/agent/__tests__/AgentService.isTrivialInput.test.ts` | Real pure classifier with trivial versus domain inputs; a regression only changes greeting handling, so low stakes. |  |
| 3 | media | 7 | `packages/renderer/src/services/agent/__tests__/AgentVoiceRegistry.test.ts` | Real markdown-to-speech stripping and override persistence; the 31-agent and curated-voice checks mostly restate constants. |  |
| 3 | data | 13 | `packages/renderer/src/services/agent/__tests__/DatasetQuality.validation.test.ts` | Real schema and duplicate-ID checks on JSONL datasets, but several thresholds are loose and the summary test only logs. |  |
| 3 | agent | 1 | `packages/renderer/src/services/agent/__tests__/Keeper_AgentContext.test.ts` | Heavily mocked chain; checks truncation limit 15000 and session persistence, but relies on a 200ms sleep. |  |
| 3 | agent | 2 | `packages/renderer/src/services/agent/__tests__/RAGAgent.test.ts` | Pins fallback progress messages on RAG error and empty result; mocks retrieval and fetch. |  |
| 3 | agent | 4 | `packages/renderer/src/services/agent/__tests__/fine-tuned-models.test.ts` | Checks flag-off throw and registry key/format coverage; does not verify endpoints are live. |  |
| 3 | agent | 15 | `packages/renderer/src/services/agent/__tests__/scopeEnforcement.test.ts` | Real sameDepartment/isHead logic, but the coverage tests just restate a hardcoded head list. |  |
| 3 | agent | 4 | `packages/renderer/src/services/agent/a2a/A2AClient.test.ts` | Pins handshake gate before invoke; rest checks mocked fetch URLs and mocked crypto, mostly wiring. |  |
| 3 | data | 5 | `packages/renderer/src/services/agent/agent_restore.test.ts` | Checks unconfirmed memory write maps to failure; otherwise presence checks and mocked engine pass-through. |  |
| 3 | agent | 2 | `packages/renderer/src/services/agent/components/__tests__/AgentExecutor.swarm.test.ts` | Checks swarmId propagation into startTrace args with mocked trace service and registry; narrow decision. |  |
| 3 | agent | 12 | `packages/renderer/src/services/agent/creative_agent_hardening.test.ts` | Documented regression guards with incident dates, but mostly presence and type-level checks on constants. |  |
| 3 | media | 3 | `packages/renderer/src/services/agent/definitions/PrintToolDeclarations.test.ts` | Real pool-capacity retention and preset enum checks; source-string grep for Creative wiring is weak. |  |
| 3 | agent | 3 | `packages/renderer/src/services/agent/evolution/GeminiEvolution.test.ts` | Retry on mutation failure is real, but elitism and population checks repeat EvolutionEngine tests. |  |
| 3 | data | 1 | `packages/renderer/src/services/agent/evolution/HelixChronos.test.ts` | One narrow real check: undefined or null generation coerced so offspring generation is 1. |  |
| 3 | agent | 2 | `packages/renderer/src/services/agent/evolution/HelixDiversity.test.ts` | Lineage and elitism checks are real; diversity test uses Math.random mutation and mostly re-measures the mock. |  |
| 3 | agent | 7 | `packages/renderer/src/services/agent/evolution/HelixEvolution.test.ts` | Deadlock partial-population check is unique; elitism, lineage and micro-universe checks repeat other engine files. |  |
| 3 | agent | 2 | `packages/renderer/src/services/agent/evolution/HelixGeminiVerification.test.ts` | Micro-universe lineage and elitism checks repeat other Gemini loop files; retry-on-failure check is real. |  |
| 3 | agent | 2 | `packages/renderer/src/services/agent/evolution/HelixImmunity.test.ts` | Crashing fitness agent purge is real; the same crash-culling behaviour is already covered by FitnessValidator. |  |
| 3 | agent | 1 | `packages/renderer/src/services/agent/evolution/HelixSafetyFilter.test.ts` | Deterministic retry past safety violations with exact survivor prompts; same safety-retry case already in EvolutionaryLoop. |  |
| 3 | agent | 2 | `packages/renderer/src/services/agent/evolution/IcarusCheck.test.ts` | Infinity clamp and elite ranking are real; JSON persistence check is loose (>1e9) and overlaps FitnessStability. |  |
| 3 | agent | 5 | `packages/renderer/src/services/agent/governance/AgentEventBus.test.ts` | Mostly event-field pass-through checks; the overlapping tool-call correlation and failed-result mapping are real. |  |
| 3 | media | 4 | `packages/renderer/src/services/agent/instruments/ImageGenerationInstrument.test.ts` | Checks default imageSize passthrough and rejection of bad size; third test mostly asserts static config values |  |
| 3 | agent | 11 | `packages/renderer/src/services/agent/memory/AutoMemoryExtractor.test.ts` | Filters empty messages and caps at 20; config merge and error swallow real, but start idempotency has no assertion |  |
| 3 | agent | 5 | `packages/renderer/src/services/agent/memory/BigBrainEngine.formatForPrompt.test.ts` | Pure prompt formatting; mostly string-containment checks on wrapper tags and section presence |  |
| 3 | agent | 11 | `packages/renderer/src/services/agent/memory/__tests__/CaptainsLogService.test.ts` | Summary grouping is real; most tests check setDoc/arrayUnion received the entry the test itself passed |  |
| 3 | agent | 9 | `packages/renderer/src/services/agent/orchestration/__tests__/AgentGraphService.test.ts` | Graph progression and unreachable-node failure asserted, but much is mocked-state driven and prompt-string checks on mock calls. |  |
| 3 | agent | 4 | `packages/renderer/src/services/agent/specialists/GeneralistAgent.test.ts` | Checks prompt includes brand context and tool dispatch reaches mocked image service; declaration presence checks are wiring. |  |
| 3 | agent | 2 | `packages/renderer/src/services/agent/tools/SwarmToolsStreaming.test.ts` | Checks delta accumulation and stream-vs-invoke transport choice; A2A client mocked, thin otherwise. |  |
| 3 | media | 5 | `packages/renderer/src/services/agent/tools/__tests__/AnimateStill.test.ts` | Some real preset fallback and input validation; much is asserting mocked renderer call args. |  |
| 3 | ui | 9 | `packages/renderer/src/services/agent/tools/__tests__/CanvasTools.test.ts` | Real excerpt and panel summary logic plus type validation; rest is store push mock wiring. |  |
| 3 | media | 26 | `packages/renderer/src/services/agent/tools/__tests__/DirectorTools.test.ts` | Mixed: some real capacity-error and upload-resolution guards; many generateImages arg-passthrough checks, some toBeDefined only. |  |
| 3 | media | 8 | `packages/renderer/src/services/agent/tools/__tests__/ExportPlatformAssets.test.ts` | Honest-failure guards on unsaved data URLs; file itself says structural only, mostly routing mock checks. |  |
| 3 | agent | 4 | `packages/renderer/src/services/agent/tools/__tests__/HarnessTools.test.ts` | Real merch compile output and single-save check; domain registry test is presence-only. |  |
| 3 | ui | 4 | `packages/renderer/src/services/agent/tools/__tests__/ProjectCanvasTools.test.ts` | Real projection of blocks, edges and blockType filter; truncation not actually length-checked. |  |
| 3 | media | 4 | `packages/renderer/src/services/agent/tools/__tests__/RenderTypography.test.ts` | Real opentype glyph path output checked, but error and history-record checks are thin wiring around mocked FontLibrary. |  |
| 3 | other | 5 | `packages/renderer/src/services/agent/tools/__tests__/ScanBrandCompliance.test.ts` | Checks asset resolution and forwarded args to mocked scanner; the missing-kit and pass cases mostly echo mock results. |  |
| 3 | media | 4 | `packages/renderer/src/services/agent/tools/__tests__/VideoTools.whisk.test.ts` | Checks override precedence and whisk gating on mocked service; mostly asserts mock call arguments. |  |
| 3 | agent | 2 | `packages/renderer/src/services/agent/utils/SummaryService.test.ts` | Two guard tests: failure and empty summary must reject; small surface, model call mocked. |  |
| 3 | agent | 5 | `packages/renderer/src/services/agent/utils/ZodUtils.test.ts` | Checks Zod-to-tool-parameter type mapping for objects, arrays, enums; shallow type-string assertions only. |  |
| 3 | agent | 2 | `packages/renderer/src/services/agent/utils/durableReportReceipt.test.ts` | Small reducer for report receipts; checks joining and mixed-batch or failure undefined results. |  |
| 3 | data | 2 | `packages/renderer/src/services/assets/assetVersionDocument.test.ts` | Pure serializer checks omit undefined and keep failed compliance and zero scores; small surface. |  |
| 3 | media | 2 | `packages/renderer/src/services/audio/ForensicAuditService.test.ts` | Clipping prescreen is real logic; audit test mostly checks prompt substrings around a mocked model result. |  |
| 3 | ui | 10 | `packages/renderer/src/services/brand/BrandSyncService.test.ts` | Real hex normalization and directive rule replacement, but much is store/CSS/event wiring asserted via mocks. |  |
| 3 | ui | 7 | `packages/renderer/src/services/brand/updateBrandColor.test.ts` | Checks name matching (exact, partial, case, ambiguity) and hex preservation against a mocked store. |  |
| 3 | media | 3 | `packages/renderer/src/services/canvas/BundledArtworkFonts.test.ts` | Checks zip filename, WOFF2 magic bytes, and OFL license text presence for each bundled font. |  |
| 3 | media | 6 | `packages/renderer/src/services/canvas/__tests__/ArtworkSocial.test.ts` | Checks social preset and proportional reframing on resize; preset constant asserts are thin wiring. |  |
| 3 | media | 11 | `packages/renderer/src/services/canvas/__tests__/CanvasDoc.test.ts` | Adjustment-to-filter mapping and immutable patches, but much is shape and filter-type presence checks. |  |
| 3 | data | 3 | `packages/renderer/src/services/canvas/__tests__/CanvasDocumentService.test.ts` | Null/malformed/mismatched reads and newest-first sort; saved-location rejection repeats CanvasDocValidation. |  |
| 3 | media | 2 | `packages/renderer/src/services/canvas/__tests__/MaskService.test.ts` | Mocked worker failure recovery and mask output; much is transport wiring, though mask results are checked. |  |
| 3 | data | 3 | `packages/renderer/src/services/commands/EntryCommandSyncService.test.ts` | Checks user and team Firestore mirroring and surface filtering on hydrate; Firestore is fully mocked. |  |
| 3 | media | 2 | `packages/renderer/src/services/creative/CreativeMediaHandoffService.test.ts` | Frame extraction and upload args are mock-checked; non-video rejection before upload is the real decision. |  |
| 3 | media | 14 | `packages/renderer/src/services/creative/FreeMiniCampaignService.test.ts` | Mostly file-type and size validators plus a no-save-claim check; download naming and clip logic add some signal. |  |
| 3 | ui | 3 | `packages/renderer/src/services/creative/__tests__/PromptAdditiveTracker.test.ts` | Checks usage counting, category filtering and limit on a small in-memory tracker; simple logic. |  |
| 3 | distribution | 10 | `packages/renderer/src/services/distribution/adapters/DistributionAdapters.test.ts` | Takedown honesty check is real; connection-required and SFTP-stub tests are thin status assertions |  |
| 3 | distribution | 2 | `packages/renderer/src/services/distribution/proprietary-ingestion/IngestionNotificationMapperDeals.test.ts` | Checks channel-type on streaming and download deals from mapper output; partly overlaps the Distribution file |  |
| 3 | distribution | 10 | `packages/renderer/src/services/distribution/proprietary-ingestion/MEADService.test.ts` | Single test mapping marketing, bio and lyrics fields; imports fixture from another test file |  |
| 3 | other | 6 | `packages/renderer/src/services/email/__tests__/EmailMutationFailures.test.ts` | Six near-identical tests checking provider error messages on non-OK fetch responses; little other logic |  |
| 3 | data | 2 | `packages/renderer/src/services/foundry/__tests__/ControlledExperimentRunner.test.ts` | Runs two mutation experiments on a TSV and checks invariant flags and summary text; narrow coverage. |  |
| 3 | agent | 5 | `packages/renderer/src/services/intelligence/FirebaseIntelligenceService.config.test.ts` | Checks model name mapping and thinking/grounding config in outgoing request bodies; mostly config mapping. |  |
| 3 | agent | 3 | `packages/renderer/src/services/intelligence/__tests__/Caching.test.ts` | Checks second identical call is served from cache via fetch call count; few cases, mock-driven. |  |
| 3 | agent | 6 | `packages/renderer/src/services/intelligence/__tests__/ContextStress.test.ts` | Real truncation limits and first-message anchor checks; includes wall-clock duration assertion under 500ms. |  |
| 3 | media | 3 | `packages/renderer/src/services/intelligence/__tests__/QA_Voice.test.ts` | Empty-text rejection is real validation; sanitize and error-rethrow tests mostly check passthrough to mocked callable. |  |
| 3 | agent | 5 | `packages/renderer/src/services/intelligence/context/ContextManager.test.ts` | Exact token estimate and truncation are real, but truncation largely repeats keeper file; context-tokens check is toBeGreaterThan(0). |  |
| 3 | agent | 5 | `packages/renderer/src/services/intelligence/context/IntelligenceResponseCache.test.ts` | Checks key stability and model differentiation; TTL test relies on 10ms vs 20ms real timers; prune test only checks clear. |  |
| 3 | agent | 3 | `packages/renderer/src/services/intelligence/context/Keeper_SmartContext.test.ts` | Real survivor-selection outputs; anchor, recency and system-instruction floor overlap heavily with keeper test. |  |
| 3 | agent | 5 | `packages/renderer/src/services/intelligence/context/Keeper_TokenBudget.test.ts` | Real truncation outputs and budget bound check; many scenarios duplicate the keeper truncation file; Date-based timing check is loose. |  |
| 3 | media | 2 | `packages/renderer/src/services/intelligence/generators/DirectImageGenerator.test.ts` | Maps RESOURCE_EXHAUSTED to retryable RATE_LIMITED; delegation test only checks mocked service was called with fields. |  |
| 3 | other | 24 | `packages/renderer/src/services/marketing/CampaignIntelligenceService.test.ts` | Some real decisions (failed post status, empty-video rejection), but many tests only check mocked AI calls and passthrough. |  |
| 3 | other | 5 | `packages/renderer/src/services/marketing/PreSaveCampaignService.test.ts` | Validates campaign ID format and rejects malformed backend response; most tests are callable pass-through checks. |  |
| 3 | media | 2 | `packages/renderer/src/services/marketing/ShortFormReelService.test.ts` | Checks hook ordering and 9:16 project layout timing; heavily mocked services and generation call args. |  |
| 3 | infra | 2 | `packages/renderer/src/services/marketing/marketingContract.test.ts` | Export-name presence check on backend index; second test verifies unavailable-error mapping only |  |
| 3 | data | 7 | `packages/renderer/src/services/memory/CareerMemoryArchiveService.test.ts` | Sort and cap plus category grouping are real; most other tests only check mapped output |  |
| 3 | ui | 4 | `packages/renderer/src/services/moments/confetti.test.ts` | Palette restatement plus rAF auto-stop and reduced-motion no-op; little else |  |
| 3 | infra | 12 | `packages/renderer/src/services/observability/BundleAnalysisService.test.ts` | Real budget threshold and violation logic; size formatting and summary checks are shallow |  |
| 3 | infra | 14 | `packages/renderer/src/services/observability/RequestTracingService.test.ts` | Trace lifecycle, error and tag state asserted; several cases are length or defined checks |  |
| 3 | data | 3 | `packages/renderer/src/services/onboarding/passportHydrationService.test.ts` | Assessment-to-profile mapping and non-overwrite rule; only three short cases |  |
| 3 | agent | 11 | `packages/renderer/src/services/persona/PersonaControlGroup.test.ts` | Threshold and fader resolution are real; arity checks and smoke test are weak |  |
| 3 | agent | 12 | `packages/renderer/src/services/persona/PersonaInteractionRecorder.test.ts` | Owner-scoped write and id validation; final arity check and it.each wrappers are shallow |  |
| 3 | agent | 2 | `packages/renderer/src/services/persona/preserveCompletedResponse.test.ts` | Two cases on a small pure text-preservation helper; thin but asserts real output |  |
| 3 | data | 4 | `packages/renderer/src/services/remote/__tests__/dispatchPayload.test.ts` | Four cases on a small pure payload serializer; drops undefined and keeps falsy values |  |
| 3 | data | 3 | `packages/renderer/src/services/remote/__tests__/relayRecordsServerOwned.test.ts` | Regex on source text for deleteDoc/writeBatch; guards documented ISSUE-1730 regression but is a static presence check |  |
| 3 | data | 5 | `packages/renderer/src/services/storage/repository_profile.test.ts` | Profile save/load is mock echo; anonymous-user no-cloud-sync boundary checks are the meaningful part |  |
| 3 | media | 1 | `packages/renderer/src/services/storage/safeStorageFetch.test.ts` | Checks fallback to callable bridge after two fetch failures and decoded bytes; fetch fully stubbed |  |
| 3 | media | 3 | `packages/renderer/src/services/storage/storageUri.test.ts` | Real URL-to-gs:// string conversion for two URL shapes; small pure helper coverage |  |
| 3 | other | 3 | `packages/renderer/src/services/timeline/TimelinePhaseTemplates.test.ts` | Cross-template phase-range invariant is real; other checks restate template names and counts |  |
| 3 | data | 2 | `packages/renderer/src/services/touring/SetlistDraftService.test.ts` | Real calendar-date validation incl. leap day; only a single schema rule covered |  |
| 3 | ui | 4 | `packages/renderer/src/services/typography/__tests__/TypographyPanel.test.tsx` | Renders panel with FontLibrary mocked; checks upload call, history record and error text. |  |
| 3 | media | 6 | `packages/renderer/src/services/video/LensVeoCompliance.test.ts` | Real MIME guard and safety-error propagation; most timing and metadata asserts echo mock-supplied values. |  |
| 3 | media | 8 | `packages/renderer/src/services/video/VeoCompliance.test.ts` | Safety-error and MIME-guard propagation are real; Flash/Pro timing and metadata asserts echo mock data. |  |
| 3 | media | 8 | `packages/renderer/src/services/video/VideoUploadService.test.ts` | Real size and type validation; cache, content-type and metadata checks only assert mock call arguments. |  |
| 3 | media | 1 | `packages/renderer/src/services/video/VideoUploadThumbnail.test.ts` | Pins timeout cleanup of object URL, element and listeners under fake timers; DOM fully stubbed. |  |
| 3 | media | 6 | `packages/renderer/src/services/video/__tests__/RenderService.contract.test.ts` | Shared renderer contract suite run against in-memory stub invoker; file has no own it() titles, the quote is the suite name. |  |
| 3 | media | 4 | `packages/renderer/src/services/video/__tests__/StillMotionRenderer.test.ts` | Project shape and intensity validation are real; render-contract check is mostly mock wiring. |  |
| 3 | media | 4 | `packages/renderer/src/services/video/__tests__/VeoGenerationPipeline.test.ts` | Mock-timed safety and Pro/Flash timeout checks through real waitForJob; metadata asserts echo mock data. |  |
| 3 | media | 6 | `packages/renderer/src/services/video/nle/useNLEPlayback.test.ts` | Checks hook playhead and play/pause state and cleanup; GL context fully mocked, mixed signal. |  |
| 3 | media | 14 | `packages/renderer/src/services/video/treatmentPresets.test.ts` | Keyword-to-preset resolution and override precedence are real logic, but many cases restate preset constants. |  |
| 3 | media | 3 | `packages/renderer/src/services/video/videoAspectRatio.test.ts` | Three cases on one small pure normalization function; narrow but real assertions. |  |
| 3 | media | 3 | `packages/renderer/src/utils/__tests__/video.test.ts` | Size guard and fps frame alignment are real; DOM fully mocked and one case relies on setTimeout yielding. |  |
| 3 | other | 15 | `packages/renderer/src/utils/dateUtils.test.ts` | Simple string/date helpers with real output asserts; trivial logic, no mocks. |  |
| 3 | ui | 2 | `packages/renderer/src/utils/dynamicImport.test.ts` | URL rewrite for chunk-reload recovery; small pure function with concrete output checks. |  |
| 3 | ui | 5 | `packages/renderer/src/utils/moduleDeepLink.test.ts` | Query parsing and campaign-route redirect logic; small but real output assertions. |  |
| 3 | data | 2 | `packages/renderer/src/utils/timestamps.test.ts` | Converts serialized Firestore timestamps with fallbacks; small conversion with real asserts. |  |
| 3 | infra | 10 | `packages/rights-browser-worker/src/boardroomViewport.test.ts` | Viewport size bounds validation; small pure guard with a table of cases. |  |
| 3 | infra | 26 | `packages/sdk/src/client.test.ts` | Retry-policy and path-encoding checks are real; many 'has method' typeof checks are weak. |  |
| 3 | media | 3 | `packages/video-compiler/src/adMatrixTemplates.test.ts` | Checks ad shape canvas sizes and safe-zone geometry of compiled clips; little beyond layout arithmetic and field overrides. |  |
| 3 | media | 1 | `packages/video-compiler/src/compiler.playbackRate.test.ts` | Checks 2x source trim maps to half-second duration and playback rate; overlaps compiler.test clamp coverage. |  |

## Tier C

| Score | Area | Cases | File | Reviewer note | Cited in |
|---|---|---|---|---|---|
| 4 | ui | 6 | `packages/admin-dashboard/src/components/modules/GoogleHub.test.tsx` | Pins unknown-vs-unlinked state transitions on status and list failures; fetch is the only mock. |  |
| 4 | infra | 4 | `packages/firebase/src/__tests__/log_health_check.test.ts` | Real accounting for pass rate, skipped count and healthy gating on runner exit. |  |
| 4 | agent | 2 | `packages/firebase/src/functions/agent/AgentTriad.test.ts` | Triad loop: explicit failure when unconfigured; feedback-driven retry asserting final result and generator args. |  |
| 4 | agent | 4 | `packages/firebase/src/functions/agent/executionGraphStore.test.ts` | Issue identity merge, repeat reports as no-op preserving progress, rejects non-canonical URLs and capacity overflow. |  |
| 4 | agent | 3 | `packages/firebase/src/functions/agent/workflowExecutionCallables.test.ts` | Validator rejects cycles, duplicates, bad refs, oversized graphs, and caller-owned userId or status; several bare toThrow. |  |
| 4 | agent | 3 | `packages/firebase/src/functions/agent/workflowExecutionGraph.test.ts` | Dependency release, active-step check, and stale or cancelled worker claim rejection; pure state logic. |  |
| 4 | media | 5 | `packages/firebase/src/functions/creative/evaluateVideoAdCut.test.ts` | Input validation, budget denial, score clamping, forced pass threshold and reservation settlement on real logic. |  |
| 4 | agent | 9 | `packages/firebase/src/functions/encounters/processEncounterPipeline.wiring.test.ts` | Real multi-asset assembly with a fake model client; checks caps, finish reasons and uncited output rejection. |  |
| 4 | other | 9 | `packages/firebase/src/functions/events/masterMilestonePush.test.ts` | Milestone-only push filtering, receipt-based idempotent send, retry on failure, and no internal reasons or hashes in payload. |  |
| 4 | agent | 14 | `packages/firebase/src/functions/intelligence/typesafeClient.test.ts` | Transport error-kind mapping, timeouts with fake timers, and pre-send size bounds for the System One client. |  |
| 4 | agent | 7 | `packages/firebase/src/functions/knowledge/evaluation/TypeSafeEvidenceProvider.test.ts` | Adapter payload minimisation, Noul probability mapping, malformed-probability rejection and API key redaction asserted. |  |
| 4 | agent | 6 | `packages/firebase/src/functions/knowledge/evidenceJudgment.test.ts` | Exact precision, recall, FP/FN and cosine outputs asserted on fixtures with no mocks; baseline weaknesses pinned. |  |
| 4 | agent | 2 | `packages/firebase/src/functions/knowledge/vectorEncoding.test.ts` | Decodes real SDK vector values and fails closed on malformed embeddings, with downstream cosine checked. |  |
| 4 | media | 2 | `packages/firebase/src/functions/print/pressPdf.test.ts` | Real PDF codec output: CMYK pixels, ICC profile, trim and bleed boxes, and resolution-loss rejection asserted. |  |
| 4 | media | 4 | `packages/firebase/src/functions/video/approveSessionEditPlan.test.ts` | Low-confidence segment requires explicit acknowledgment; approver recorded; cross-owner approval denied. |  |
| 4 | infra | 4 | `packages/firebase/src/functions/video/dispatchCloudVideoRender.test.ts` | Deterministic task name dedupe, owner-mismatch skip, enqueue failure propagated for retry; unsafe worker URL rejected. |  |
| 4 | media | 6 | `packages/firebase/src/functions/video/generateSessionEditPlan.test.ts` | Validates model segment timing and provenance, reuse, cross-owner and incomplete-session denial. |  |
| 4 | agent | 11 | `packages/firebase/src/lib/PersonaCacheManager.test.ts` | Cache reuse, staleness replacement, invalidation and delete-failure tolerance asserted on the cache lifecycle. |  |
| 4 | agent | 9 | `packages/firebase/src/lib/PersonaMeasurement.test.ts` | Real nearest-band selection, anchor caching, dimension check and telemetry payload; embedding client mocked at boundary. |  |
| 4 | media | 4 | `packages/firebase/src/lib/long_form_video.bpm.test.ts` | Real duration quantization logic and legacy totalDuration fallback asserted on concrete outputs; schema parse checks. |  |
| 4 | agent | 9 | `packages/firebase/src/lib/specialistAvailability.test.ts` | Real failure classification table and asserts provider status/message content is never leaked in public payload. |  |
| 4 | infra | 4 | `packages/firebase/src/mcp/messageUrl.test.ts` | Validates callback URL builder against userinfo, path, query, fragment and emulator misconfiguration; small but real. |  |
| 4 | other | 3 | `packages/firebase/src/mcp/tools/__tests__/generatePlaylistPitch.test.ts` | Pure grounding extractor: asserts precedence of top-level vs nested metadata and filtering of empty track titles. |  |
| 4 | other | 6 | `packages/firebase/src/mcp/tools/__tests__/scheduleCampaignWaterfall.test.ts` | Real date-offset arithmetic across month and year boundaries, input validation, and ownership denial; some wiring checks. |  |
| 4 | other | 4 | `packages/firebase/src/orchestration/fsm/machine.test.ts` | Real campaign state machine: default IDLE, retry counting on FAILED, and terminal COMPLETED rejection; fake Firestore only. |  |
| 4 | other | 25 | `packages/landing/src/lib/nowWhatCampaign.test.ts` | Attribution parser allowlists params, drops email and bounds length; campaign priority mapping pinned to distinct recommendations. |  |
| 4 | media | 5 | `packages/landing/src/lib/soundtrack.test.ts` | Checks non-audio and error responses return null and timeout aborts fetch; real logic, fake timers. |  |
| 4 | ui | 12 | `packages/landing/src/three/quality.test.ts` | Pure tier-detection and profile branching with explicit input-output assertions; last test weak. |  |
| 4 | media | 8 | `packages/main/src/handlers/sonic_bridge.test.ts` | Watcher lifecycle state machine: folder grant, bounce events, stop during picker, stale window cleanup asserted. |  |
| 4 | media | 7 | `packages/main/src/services/media/MediaOps.test.ts` | Real FFmpeg probe, trim, rescale, audio swap and JPEG output checked against output properties. |  |
| 4 | media | 8 | `packages/main/src/services/video/HyperFramesAdapter.test.ts` | Shared contract suite on real local render; completion polls with real-time deadline and sleeps. |  |
| 4 | media | 2 | `packages/main/src/services/video/hyperframes/compiler.parity.test.ts` | Runs real hyperframes lint on every parity fixture and renders one composition, probing duration on output. |  |
| 4 | media | 8 | `packages/render-worker/src/worker.test.ts` | Job state machine, lease reclaim, staging and a real ffmpeg render; e2e is slow and environment-bound. |  |
| 4 | ui | 8 | `packages/renderer/src/components/kokonutui/ai-input-search.test.tsx` | Real user-event flows: disabled state, submit value, Enter key, clear-on-send, search toggle, file select. |  |
| 4 | ui | 5 | `packages/renderer/src/components/layout/nextActionFacts.test.ts` | Pure derivation of next-action candidates; asserts priority ordering, stream threshold and text. |  |
| 4 | ui | 4 | `packages/renderer/src/components/motion-primitives/text-effect.test.tsx` | Real segmentation of lines, CRLF, blank lines and grapheme clusters into animated spans. |  |
| 4 | media | 2 | `packages/renderer/src/components/shared/AudioPIPPlayer.test.tsx` | Failed play() must roll back playing state and alert; also checks user-pause race stays silent. |  |
| 4 | ui | 2 | `packages/renderer/src/components/shared/WebcamCapture.test.tsx` | Camera track lifecycle: stops stream on unmount and on late resolution, preventing camera leaks. |  |
| 4 | agent | 1 | `packages/renderer/src/components/ui/AgentFeedbackWidget.test.tsx` | Pins required-correction validation before submit and retained draft when save fails; store mocked at boundary. |  |
| 4 | ui | 6 | `packages/renderer/src/components/ui/FirstRunTooltip.test.tsx` | Pins tip visibility state: invalid storage input, dismissal cancelling timer, ID change, Escape, storage error. |  |
| 4 | ui | 5 | `packages/renderer/src/components/ui/FormField.test.tsx` | Asserts computed id and aria-describedby composition, required and invalid state; real attribute logic. |  |
| 4 | media | 4 | `packages/renderer/src/components/ui/PrintSpecDialog.test.tsx` | Asserts computed print dimensions, DPI and upscale verdict from source size and preset, plus plan resolution. |  |
| 4 | ui | 3 | `packages/renderer/src/components/ui/PromptDialog.root.test.tsx` | Pins IME composing Enter not submitting, and Escape closing only the top stacked prompt with focus restore. |  |
| 4 | ui | 2 | `packages/renderer/src/components/ui/SectionCard.test.tsx` | Checks focus restoration and hidden content on collapse, plus toggle not submitting enclosing form; real interaction state. |  |
| 4 | ui | 1 | `packages/renderer/src/components/ui/WorkspaceBackground.test.tsx` | Verifies inert/aria-hidden isolation of covered workspace and that unsent draft input survives mode toggle. |  |
| 4 | ui | 4 | `packages/renderer/src/components/ui/progress.test.tsx` | Pins clamping, NaN indeterminate state, and ARIA value consistency for a custom max; real logic. |  |
| 4 | ui | 11 | `packages/renderer/src/components/ui/prompt-input-actions.test.tsx` | Pins Enter consumption by caller, IME composition guard, loading disables input and tooltip labelling with real state. |  |
| 4 | ui | 8 | `packages/renderer/src/components/ui/prompt-input.test.tsx` | Real typing and submit behaviour, loading and disabled blocking; focus-class and height checks are weak. |  |
| 4 | ui | 3 | `packages/renderer/src/components/ui/table.mobile.test.tsx` | Pins overflow-driven tabindex/region toggling and observer disconnect; the class-presence tests are weak. |  |
| 4 | ui | 4 | `packages/renderer/src/components/ui/tabs.a11y.test.tsx` | Click composition with controlled selection and preventDefault blocking; arrow-key navigation repeats tabs.test. |  |
| 4 | ui | 10 | `packages/renderer/src/components/ui/tabs.test.tsx` | Roving tabindex, hidden-trigger skipping, RTL and vertical arrow navigation asserted on focus and selection state. |  |
| 4 | agent | 30 | `packages/renderer/src/config/__tests__/liveConversationJudgments.test.ts` | Pins parsing of model answers, confidence thresholds, deterministic fallbacks and no-none criteria; callable mocked at boundary. |  |
| 4 | media | 4 | `packages/renderer/src/config/typesafeJudgments.adMatrix.test.ts` | Checks heuristic overlong-copy flags and Jev answer mapping to scores, pre-flight pass/fail and patches. |  |
| 4 | agent | 20 | `packages/renderer/src/config/typesafeJudgments.additiveRanking.test.ts` | Verifies shortlist permutation, rejection of undeclared IDs and low confidence, and baseline fallback on real outputs. |  |
| 4 | agent | 14 | `packages/renderer/src/config/typesafeJudgments.boardroom.test.ts` | Heuristic URL and workspace routing asserted on real outputs; Jev answer mapping and low-confidence fallback pinned. |  |
| 4 | media | 7 | `packages/renderer/src/config/typesafeJudgments.maskedText.test.ts` | Pure decision-band function tested against confidence and probability thresholds, with image fallback on invalid answers. |  |
| 4 | agent | 14 | `packages/renderer/src/config/typesafeJudgments.mobileRemote.test.ts` | Heuristic routing across six tabs, Jev mapping and fallbacks, budget checkpoint failure blocking the remote call. |  |
| 4 | media | 13 | `packages/renderer/src/config/typesafeJudgments.syncMood.test.ts` | Decision table for sync mood tags: applies threshold, undeclared choice deferral, per-request cap and fallback map. |  |
| 4 | ui | 10 | `packages/renderer/src/core/App.remoteSurface.test.ts` | Pure routing predicates; asserts exact booleans for phone, tablet, desktop, Electron and legacy-link routes. |  |
| 4 | infra | 2 | `packages/renderer/src/core/components/UpdaterMonitor.test.tsx` | Drives updater event state machine and asserts download args and resulting UI state transitions |  |
| 4 | media | 7 | `packages/renderer/src/core/components/chat/annotator/__tests__/ImageAnnotator.test.tsx` | Drawn stroke maps to annotation coords and color prompts; Apply gating and error recovery asserted |  |
| 4 | infra | 4 | `packages/renderer/src/core/events.test.ts` | Real EventBus logic: listener error isolation, async rejection, snapshot delivery, owned unsubscribe |  |
| 4 | infra | 3 | `packages/renderer/src/core/hooks/usePowerState.test.ts` | Pins race guard: late initial power state cannot overwrite live event; checks listener cleanup |  |
| 4 | ui | 3 | `packages/renderer/src/core/layout/workspaceWidthBudget.test.ts` | Pure layout budget algorithm with concrete width outputs across three viewport cases |  |
| 4 | media | 1 | `packages/renderer/src/core/store/canvasHistoryIntegration.test.ts` | Real undo and redo stacks on the root store for artwork and layer edits; asserts resulting doc state |  |
| 4 | agent | 13 | `packages/renderer/src/core/store/slices/__tests__/agentPlanSlice.test.ts` | Plan step state machine: running, done, failed, skipped terminal transitions and history move with no duplicates |  |
| 4 | ui | 10 | `packages/renderer/src/core/store/slices/__tests__/appSlice.test.ts` | Covers project-scoped board reset and debounced panel toggles; real state transitions asserted, but some toggle checks are trivial. |  |
| 4 | agent | 3 | `packages/renderer/src/core/store/slices/agentFeedbackSlice.test.ts` | Feedback stays open on storage failure and requires signed-in user; saveFeedback mocked at I/O boundary. |  |
| 4 | media | 15 | `packages/renderer/src/core/store/slices/creative/__tests__/canvasEditorSlice.test.ts` | Undo/redo history, layer ops and cover crop math asserted on real doc state; some open checks trivial. |  |
| 4 | ui | 5 | `packages/renderer/src/core/store/slices/creative/__tests__/creativeControlsSlice.test.ts` | View-mode back/forward history with dedupe and 30-entry cap; pure state machine with exact arrays asserted. |  |
| 4 | media | 15 | `packages/renderer/src/core/store/slices/creative/__tests__/creativeHistorySlice.test.ts` | Import offsets, aspect ratio and file-node extensions asserted on real outputs; Image mocked, one 20ms sleep. |  |
| 4 | other | 3 | `packages/renderer/src/core/store/slices/handoffSlice.test.ts` | Per-target handoff slots, replacement warning and 10-minute expiry checked on real slice state. |  |
| 4 | agent | 8 | `packages/renderer/src/core/store/slices/meetingRoomContext.test.ts` | Resolves active room vs Boardroom context and session restore on real store state; ISSUE-1733 guards. |  |
| 4 | agent | 6 | `packages/renderer/src/core/store/slices/meetingRoomSlice.test.ts` | Roster lock, archive fallback and project assignment asserted on state; two 50ms sleeps. |  |
| 4 | agent | 3 | `packages/renderer/src/hooks/useBoardroomContextHandshake.test.ts` | Publishes only durable Boardroom assets with lineage, skips ephemeral data URIs and non-Boardroom outputs. |  |
| 4 | ui | 14 | `packages/renderer/src/hooks/useFocusTrap.test.tsx` | Real focus-trap behaviour: wrap order, stacked dialogs, hidden and disabled controls, focus restore asserted on DOM. |  |
| 4 | ui | 2 | `packages/renderer/src/hooks/useModalAccessibility.test.tsx` | Escape routes only to the topmost dialog even after a lower callback is replaced; real event dispatch asserted. |  |
| 4 | ui | 1 | `packages/renderer/src/hooks/usePowerMonitor.test.ts` | Race where a late initial read must not override a newer power event; listeners unsubscribed on unmount. |  |
| 4 | ui | 6 | `packages/renderer/src/hooks/useRemoteCommandListener.showme.test.ts` | Pure selection of latest usable image, thumbnail preference and honest empty-state fallback asserted. |  |
| 4 | ui | 10 | `packages/renderer/src/lib/format.test.ts` | Pure byte-size formatter with exact boundary and precision outputs; low stakes but real logic. |  |
| 4 | media | 5 | `packages/renderer/src/lib/imageDataUrl.test.ts` | Data-URL to Blob decoding checked on exact bytes and rejection of invalid inputs. |  |
| 4 | agent | 3 | `packages/renderer/src/modules/agent/components/InboxTab.email-actions.test.tsx` | Pins optimistic-update rollback and error toast when provider star, trash or read calls fail. |  |
| 4 | agent | 9 | `packages/renderer/src/modules/agent/services/VenueScoutService.test.ts` | Real filter, fit-score and invalid-row skipping logic; Firestore mocked at I/O; some tests only assert no writes. |  |
| 4 | ui | 2 | `packages/renderer/src/modules/boardroom/components/BoardroomHostedBrowser.roomAddress.test.tsx` | Pins room address sync from socket state, including ignoring late pages after navigation; regression ISSUE-1733. |  |
| 4 | media | 21 | `packages/renderer/src/modules/creative/__tests__/creativeInterconnect.contract.test.ts` | Handoff type gating, shared Zod gs:// payload contracts and VideoDirector canonicalization; some tests re-derive logic locally. |  |
| 4 | ui | 13 | `packages/renderer/src/modules/creative/components/CandidateReview.test.tsx` | Real selection state: toggle, select-all, subset apply; only motion is mocked. |  |
| 4 | media | 5 | `packages/renderer/src/modules/creative/components/CanvasEditor/__tests__/CanvasEditor.test.tsx` | Unmocked pure controls; asserts brightness/exposure conversion, export scale and dimension math. |  |
| 4 | ui | 12 | `packages/renderer/src/modules/creative/components/CreativeJourney.test.tsx` | Real popover state: Escape and outside-click dismissal, focus return, timed hint expiry, template routing. |  |
| 4 | media | 1 | `packages/renderer/src/modules/creative/components/PhotoSourcePanel.test.tsx` | Real unmount race: late getUserMedia stream must be stopped; deterministic promise control. |  |
| 4 | media | 3 | `packages/renderer/src/modules/creative/components/ShowroomUI.test.tsx` | ISSUE-959 intake: type and decode validation blocks store write; real branch logic. |  |
| 4 | media | 3 | `packages/renderer/src/modules/creative/components/__tests__/CharacterLibrary.test.tsx` | Real upload validation: low-res and unmeasurable brand assets rejected before any store write. |  |
| 4 | ui | 24 | `packages/renderer/src/modules/creative/components/__tests__/IngredientDropZone.test.tsx` | Real drop validation: type gating, duplicate rejection, capacity, 10MB limit; some attribute checks. |  |
| 4 | media | 8 | `packages/renderer/src/modules/creative/components/autonomousLabSequence.test.ts` | Pure duration validator: BPM conversion, invalid segments, 60-second boundary; no mocks. |  |
| 4 | media | 3 | `packages/renderer/src/modules/creative/hooks/directVideoInputs.test.ts` | Pure manifest builder: pins first-frame precedence and role mapping for outbound video inputs. |  |
| 4 | media | 2 | `packages/renderer/src/modules/creative/plpVideoVariant.test.ts` | Checks variant helper waits for playable URL and rejects missing job IDs or output; mocks only I/O boundaries. |  |
| 4 | media | 7 | `packages/renderer/src/modules/creative/services/VideoDirector.test.ts` | Exercises deterministic judgment heuristics (no mocks) for chunk triage, continuity, jump-angle and color grade outputs. |  |
| 4 | ui | 4 | `packages/renderer/src/modules/creative/services/__tests__/CanvasOperationsService.lifecycle.test.ts` | Pins ISSUE-1391 guards: re-init disposes old instance, dispose never throws, durable image sources serialized. |  |
| 4 | media | 3 | `packages/renderer/src/modules/creative/services/__tests__/creativeManifest.test.ts` | Pure prompt-role builder and manifest compiler; asserts storage URI selection over data URI in output. |  |
| 4 | ui | 10 | `packages/renderer/src/modules/creative/services/annotationColor.test.ts` | Pure colour identity resolution across all studio colours, stamped metadata precedence, and artwork colour rejection. |  |
| 4 | ui | 25 | `packages/renderer/src/modules/creative/services/canvasStateDimensions.test.ts` | Many real edge-case assertions on pure artboard dimension, bounds and viewport math, including invalid-input rejection. |  |
| 4 | media | 8 | `packages/renderer/src/modules/creative/video/VideoWorkflow.test.tsx` | Documented ISSUE-1360 guard plus processJobUpdate metadata and anchor rehydration asserted on outputs; other checks presence-only. |  |
| 4 | ui | 1 | `packages/renderer/src/modules/creative/video/components/VideoDaisychain.interaction.test.tsx` | Runs real CreativeStudio flow, asserts no runtime crash (ISSUE-1192) and frame payload sent to generation. |  |
| 4 | ui | 2 | `packages/renderer/src/modules/creative/video/editor/components/EditorAssetLibrary.test.tsx` | Documented ISSUE-923 regression: asserts filter includes uploads and music while excluding unsupported types. |  |
| 4 | ui | 13 | `packages/renderer/src/modules/creative/video/editor/components/TimeRuler.test.tsx` | Asserts pointer scrub frame mapping, capture, clamping to duration, keyboard seek bounds and loop overlay geometry. |  |
| 4 | ui | 13 | `packages/renderer/src/modules/creative/video/editor/components/TimelineClip.test.tsx` | Asserts keyframe drag frame maths, click-vs-drag threshold, Escape cancel, lock, razor split and slip/ripple tool dispatch. |  |
| 4 | ui | 6 | `packages/renderer/src/modules/creative/video/editor/components/TreatmentSection.test.tsx` | Asserts exact updateClip payloads for entrance, count-up and audio fade edits, including conflict clearing and zero-as-off. |  |
| 4 | media | 7 | `packages/renderer/src/modules/creative/video/editor/components/VideoPreview.test.tsx` | Pins seek-on-nonce-change and artifact fallback when compile fails; compile IPC mocked, some srcdoc string checks. |  |
| 4 | media | 12 | `packages/renderer/src/modules/creative/video/editor/hooks/useTimelineDrag.multitrack.test.ts` | Real store and drag hook: track-compatibility rules, locked tracks, and cross-track move outcome asserted on state. |  |
| 4 | media | 13 | `packages/renderer/src/modules/creative/video/editor/hooks/useTimelineDrag.snap.test.ts` | Pure snapping and trim arithmetic with boundary clamps for duration and source in/out values. |  |
| 4 | media | 4 | `packages/renderer/src/modules/creative/video/editor/hooks/useVideoEditor.loopRegion.test.ts` | Real store state machine for loop region validation and playhead wrap, asserted on resulting state. |  |
| 4 | media | 13 | `packages/renderer/src/modules/creative/video/editor/hooks/useVideoEditor.splitDuplicate.test.ts` | Real store split, duplicate and ripple-delete cascades; asserts ordering, trims, keyframe partitioning and selection state. |  |
| 4 | media | 9 | `packages/renderer/src/modules/creative/video/editor/utils/keyframeUtils.test.ts` | Pure easing and keyframe interpolation with clamping; colour-class constants are a minor part. |  |
| 4 | media | 25 | `packages/renderer/src/modules/creative/video/editor/utils/mediaMetadata.test.ts` | Duration fallback chain and Storage-URL gating with fake timers; DOM and callable mocked at I/O boundary. |  |
| 4 | ui | 5 | `packages/renderer/src/modules/creative/video/editor/utils/timelineUtils.nearestTrack.test.ts` | Pure nearest-track algorithm with clamping, gap resolution and jsdom fallback, asserted on outputs. |  |
| 4 | media | 3 | `packages/renderer/src/modules/creative/video/services/StoryboardOrchestratorService.test.ts` | Sequential render orchestration, frame chaining, empty-prompt skipping and per-slot failure reporting asserted; persistence test thin. |  |
| 4 | media | 19 | `packages/renderer/src/modules/creative/video/store/videoEditorStore.adversarial.test.ts` | Real store edge invariants: track integrity, out-of-range reorder no-ops, split boundaries, keyframe collisions, and drag abort on real hook. |  |
| 4 | media | 11 | `packages/renderer/src/modules/creative/video/store/videoEditorStore.interactive.test.ts` | Real store ripple-trim, slip and transient ripple logic with downstream shift and undo asserted on state. |  |
| 4 | ui | 1 | `packages/renderer/src/modules/dashboard/components/ActivityFeed.test.tsx` | Real event bus drives tool start, failure and completion rows keyed by toolCallId; asserts resulting rendered state. |  |
| 4 | ui | 5 | `packages/renderer/src/modules/dashboard/components/AssetSpotlight.test.tsx` | Pins ISSUE-752 fix: real File attachment and panel routing, with store and fetch mocked; detail player checks. |  |
| 4 | other | 4 | `packages/renderer/src/modules/debug/useErrorReporting.test.ts` | Tests error capture from unhandled rejections, time-window expiry and one-shot prefill state with explicit timestamps. |  |
| 4 | ui | 2 | `packages/renderer/src/modules/finance/components/EarningsTable.test.tsx` | Pins page clamping when data shrinks and pageSize zero fallback; real pagination state logic, no mocks. |  |
| 4 | agent | 11 | `packages/renderer/src/modules/knowledge/components/KnowledgeChat.test.tsx` | Real stream, error, empty-response and 20s timeout state transitions; service mocked at I/O edge. |  |
| 4 | ui | 1 | `packages/renderer/src/modules/licensing/LicensingDashboard.pulse.test.tsx` | Real loading-gate regression: no empty state until both license and request streams have arrived. |  |
| 4 | media | 8 | `packages/renderer/src/modules/marketing/components/MarketingAssetGeneratorUI.test.tsx` | Pins reel and ad-matrix request args and error recovery; many large fixtures and presence checks. |  |
| 4 | ui | 4 | `packages/renderer/src/modules/marketing/components/PreSaveCampaignBuilder.test.tsx` | Pins publish-before-share gating and persistence-failure lockout; service mocked at I/O boundary. |  |
| 4 | ui | 3 | `packages/renderer/src/modules/marketing/components/UnifiedAssetLibrary.test.tsx` | Real drag-drop mapping to asset record plus dedupe and non-visual rejection outputs. |  |
| 4 | ui | 1 | `packages/renderer/src/modules/merchandise/commitLayerProperty.test.ts` | Asserts pre-edit snapshot order and object:modified emission on a real helper. |  |
| 4 | ui | 5 | `packages/renderer/src/modules/merchandise/components/AutonomousGenerationDialog.test.tsx` | Asserts prompt preserved and no history write on insertion failure; service mocked at boundary. |  |
| 4 | media | 3 | `packages/renderer/src/modules/merchandise/components/__tests__/DesignCanvas.export.test.tsx` | Asserts viewport and dimension reset before toDataURL and restore after; ordering is real logic. |  |
| 4 | media | 7 | `packages/renderer/src/modules/mobile-remote/components/CameraViewfinderModal.test.tsx` | Real crop math, torch, track stop, recorder error recovery; one test uses a real 10ms sleep. |  |
| 4 | agent | 4 | `packages/renderer/src/modules/mobile-remote/components/GenerationMonitor.component.test.tsx` | Real race and unmount-cancel logic; relies on real 10-20ms sleeps for ordering. |  |
| 4 | agent | 3 | `packages/renderer/src/modules/mobile-remote/components/GenerationMonitor.relay.test.tsx` | Pins listener-failure recovery: cancel unclaimed command, honest desktop-claimed message, resubscribe. |  |
| 4 | media | 3 | `packages/renderer/src/modules/mobile-remote/components/TransportBar.test.tsx` | Exercises real playback race handling with deferred promises, plus lock-screen binding and cleanup on unmount. |  |
| 4 | ui | 5 | `packages/renderer/src/modules/mobile-remote/useRelayFeed.test.tsx` | Hook state machine for dead listener, retained data, retry resubscribe, and stale-event ignoring; I/O mocked. |  |
| 4 | ui | 11 | `packages/renderer/src/modules/project-canvas/__tests__/canvasPresence.test.tsx` | Presence heartbeat, delete-on-unmount, cursor spatial math and stale filtering; Firestore mocked at I/O edge. |  |
| 4 | agent | 8 | `packages/renderer/src/modules/project-canvas/__tests__/phase2Acceptance.test.tsx` | Canvas edits write canonical note store, agent push provenance and conductor tools assert real store state. |  |
| 4 | agent | 5 | `packages/renderer/src/modules/publicist/PublicistAgentModule.test.ts` | Pins that model-invented contact details are discarded and missing contacts marked NOT PROVIDED; other tests only check success flags. |  |
| 4 | media | 10 | `packages/renderer/src/modules/screenwriter/screenwriterTiming.test.ts` | Pure timing validator tests: bounds, non-integers, NaN, 600-second budget; no mocks, real logic. |  |
| 4 | ui | 2 | `packages/renderer/src/modules/social/components/AccountCreationWizard.test.tsx` | ISSUE-1013 guard: readiness only after explicit transfer; unreachable asset stays in repair state. Real localStorage state. |  |
| 4 | media | 4 | `packages/renderer/src/modules/social/components/CreatePostModal.test.tsx` | Asserts scheduled payload dimensions and hashtags only after verified asset; includes real axe accessibility scan. |  |
| 4 | ui | 4 | `packages/renderer/src/modules/social/components/SocialFeed.interaction.test.tsx` | Send state machine: disabled when empty, loading, failure keeps input, media attach payload, no invented release controls. |  |
| 4 | ui | 9 | `packages/renderer/src/modules/social/components/SocialFeed.utils.test.ts` | Pure memo comparator: detects id, likes, content and media changes so feed does not show stale posts. |  |
| 4 | media | 6 | `packages/renderer/src/modules/social/tools.test.ts` | Requires real post subject, rejects reach-bait hashtags, dedupes model output; AI boundary mocked. Identity test is wiring. |  |
| 4 | agent | 3 | `packages/renderer/src/modules/touring/components/RoadMode.test.tsx` | Pins Jev routing decisions: pitstop queries go to Places not agent, fallback to prompt when no action; I/O mocked. |  |
| 4 | other | 3 | `packages/renderer/src/modules/touring/components/TourBookTab.test.tsx` | Pins promoter-email gate and no success toast on provider rejection; email service mocked at boundary |  |
| 4 | ui | 5 | `packages/renderer/src/modules/touring/itinerary.test.ts` | Pure date helpers: local-date parsing, invalid value preservation, next-stop boundary on same day |  |
| 4 | agent | 6 | `packages/renderer/src/modules/workflow/utils/validationUtils.test.ts` | Pure type-compatibility matrix for workflow connections across TRIGGER, TEXT, VIDEO, ANY handles |  |
| 4 | ui | 2 | `packages/renderer/src/providers/ResponsiveLayoutProvider.test.tsx` | Pins resize coalescing to one render per frame via render counts under fake timers |  |
| 4 | media | 13 | `packages/renderer/src/services/WhiskService.test.ts` | Real parsing validation of model output and reference fallback; some trivial defined and config checks |  |
| 4 | agent | 21 | `packages/renderer/src/services/agent/BaseAgentUsage.test.ts` | Agent loop guards: non-owner never runs image tool, iteration cap, tools withheld on final step, attachments kept out of prompt. |  |
| 4 | agent | 17 | `packages/renderer/src/services/agent/ContextStackService.test.ts` | Real stack, rolling-window eviction, summary budget and restore filtering checked against concrete outputs; some trivial empty checks. |  |
| 4 | agent | 4 | `packages/renderer/src/services/agent/OrchestrationService.test.ts` | Pins that workflows are server-owned, resume goes only via owner callable, and campaign starts need a project. |  |
| 4 | agent | 9 | `packages/renderer/src/services/agent/Phase3.test.ts` | Loop detector repetition and alternation logic plus transaction snapshot and no-store-write-before-commit checks; rollback test is weak. |  |
| 4 | agent | 9 | `packages/renderer/src/services/agent/ReflectionLoopService.test.ts` | Evaluation parsing, score clamping, markdown JSON extraction and fail-open on evaluator error checked on outputs. |  |
| 4 | infra | 5 | `packages/renderer/src/services/agent/WebSocketControlPlane.test.ts` | Checks account-boundary rejection, ack-timer clearing, disconnect rejection, backoff reset and half-open detection on fake timers with a stubbed socket. |  |
| 4 | agent | 6 | `packages/renderer/src/services/agent/WorkflowHistory.test.ts` | Pure parser and summary logic: owner/project mismatch rejection, unknown-state rejection, and completion and retry gating on outputs. |  |
| 4 | agent | 3 | `packages/renderer/src/services/agent/__tests__/BaseAgent.lock.test.ts` | Deterministic gate-based checks that same-key executions queue, chain to the newest, and release the lock only when done. |  |
| 4 | agent | 40 | `packages/renderer/src/services/agent/__tests__/HubAndSpoke.test.ts` | Canonical hub-and-spoke rule tests on pure validateHubAndSpoke: exhaustive spoke-to-spoke blocks, hierarchy, and violation text; the file other agent tests repeat. |  |
| 4 | agent | 10 | `packages/renderer/src/services/agent/__tests__/LoopDetector.speak.test.ts` | Exercises real LoopDetector logic on tool-call history; asserts isLoop and reason for billable and free tools. |  |
| 4 | agent | 4 | `packages/renderer/src/services/agent/departments.meeting-rooms.test.ts` | Real normalization logic: filters invalid IDs, dedupes, enforces head-only and conductor inclusion rules. |  |
| 4 | agent | 4 | `packages/renderer/src/services/agent/evolution/EvolutionEngine.test.ts` | Checks elitism survival, offspring generation, lineage, mutation and retry behaviour on real engine outputs. |  |
| 4 | agent | 3 | `packages/renderer/src/services/agent/evolution/HelixDoomsday.test.ts` | Asserts no crossover or mutation at max generation and mixed-generation halt; overlaps Helix loop file. |  |
| 4 | agent | 7 | `packages/renderer/src/services/agent/evolution/HelixEvolutionaryLoop.test.ts` | Real guardrails: bloat, brainless, safety retry, zero-fitness exclusion, doomsday; heavily overlaps HelixEvolution. |  |
| 4 | agent | 4 | `packages/renderer/src/services/agent/evolution/HelixFitnessStability.test.ts` | Checks Infinity clamped to MAX_VALUE, negative fitness excluded from breeding, stable sort; NaN test is conditional. |  |
| 4 | agent | 3 | `packages/renderer/src/services/agent/evolution/HelixFitnessValidator.test.ts` | Asserts zero-fitness and crashing agents never appear in lineage; mass-extinction halt with no breeding. |  |
| 4 | agent | 2 | `packages/renderer/src/services/agent/evolution/HelixGemini3Pro.test.ts` | Toxic mutant that crashes fitness is kept out of crossover pairs; verifies lineage and survivor fitness. |  |
| 4 | agent | 3 | `packages/renderer/src/services/agent/evolution/HelixGeminiLoop.test.ts` | Deterministic lineage and elitism checks, plus retry on array and circular-reference mutation outputs. |  |
| 4 | agent | 3 | `packages/renderer/src/services/agent/evolution/HelixGeminiThinking.test.ts` | Real clone-before-mutate guard protects elite parent params; type-safety test only checks length, weak. |  |
| 4 | agent | 4 | `packages/renderer/src/services/agent/evolution/HelixInbreeding.test.ts` | Asserts distinct parents, self-crossover only in extinction, and lineage; diversity test uses Math.random. |  |
| 4 | agent | 1 | `packages/renderer/src/services/agent/evolution/HelixMacroEvolution.test.ts` | Seeded multi-generation run asserts elite max never drops and optimisation thresholds on real engine output. |  |
| 4 | agent | 2 | `packages/renderer/src/services/agent/evolution/HelixMicroUniverse.test.ts` | Deterministic selection pins exact lineage and parameter blending; elites verified not mutated; retry path checked. |  |
| 4 | agent | 2 | `packages/renderer/src/services/agent/evolution/HelixPopulationControl.test.ts` | Asserts population capped at configured size with oversized elite count or oversized input, real survivor ids checked. |  |
| 4 | agent | 2 | `packages/renderer/src/services/agent/evolution/HelixResilience.test.ts` | Toxic fitness crash does not halt evolution; retry exhaustion asserted at exactly 25 attempts; exhaustion case overlaps MutationSafety. |  |
| 4 | agent | 1 | `packages/renderer/src/services/agent/evolution/HelixSelectionPressure.test.ts` | Mocked tournament draws pin that the fitter parents win and the weakest is excluded from lineage. |  |
| 4 | agent | 7 | `packages/renderer/src/services/agent/executionFailure.test.ts` | Pure outcome contracts: denied tools non-retryable, child denial not reported as success, no transport data leak. |  |
| 4 | agent | 5 | `packages/renderer/src/services/agent/governance/AgentCommunicationPolicy.meeting-rooms.test.ts` | Pins governance decisions: task delegation blocked across departments, seating violations and Boardroom tier rule return specific codes. |  |
| 4 | agent | 2 | `packages/renderer/src/services/agent/governance/AgentOptimizer.test.ts` | Asserts failure-rate computation from legacy statuses, no metric carry-over between runs, and shield-trigger suggestion output. |  |
| 4 | media | 4 | `packages/renderer/src/services/agent/governance/VideoAdAutorater.test.ts` | Exercises approve threshold, auto-redo, regression discard and brand-QC hold-back as real decision logic |  |
| 4 | media | 29 | `packages/renderer/src/services/agent/governance/VisualOutputAutorater.test.ts` | Real threshold logic, retry cap, receipt parsing rejecting non-artifact evidence; audit write is mocked |  |
| 4 | agent | 3 | `packages/renderer/src/services/agent/governance/__tests__/AgentCommunicationPolicy.test.ts` | Pins manager-route, boardroom notes-only and seating/tier violation decisions of a pure validator |  |
| 4 | agent | 3 | `packages/renderer/src/services/agent/governance/__tests__/AgentRunDeadline.test.ts` | Checks cancellation propagation, pre-dispatch rejection, and deadline timeout with fake timers |  |
| 4 | agent | 15 | `packages/renderer/src/services/agent/governance/__tests__/ExecutionTokenBudget.test.ts` | Atomic reservation, durable spend restore, refund-prevention and overflow edge cases on a spend cap |  |
| 4 | agent | 14 | `packages/renderer/src/services/agent/governance/__tests__/SemanticCallBudget.test.ts` | Pins reserve-checkpoint-dispatch ordering, abstain when over budget, and settlement on failure or invalid usage |  |
| 4 | agent | 17 | `packages/renderer/src/services/agent/governance/__tests__/TokenEstimator.test.ts` | Exact token-estimate formulas for text, tools, images, function parts, plus blocking invalid budget and output values |  |
| 4 | agent | 4 | `packages/renderer/src/services/agent/guardrails/guardrailEvidence.test.ts` | Pure projection keeps readiness questions and bounds request length without mutating input |  |
| 4 | infra | 1 | `packages/renderer/src/services/agent/observability/__tests__/MetricsService.test.ts` | Checks aggregate totals, p95, error rate and per-agent breakdown computed from trace documents; Firestore mocked |  |
| 4 | infra | 11 | `packages/renderer/src/services/agent/observability/__tests__/TraceService.test.ts` | Delegation depth guard fails closed on missing, unreadable or cyclic parents; swarmId and timestamp tests are mostly wiring |  |
| 4 | agent | 4 | `packages/renderer/src/services/agent/orchestration/BoardroomActionPlan.meeting-rooms.test.ts` | Pure parser tests for meeting-room addressing and worker allowance; overlaps validateBoardroomSteps checks in sibling file. |  |
| 4 | agent | 16 | `packages/renderer/src/services/agent/skills/ProductSkillRegistry.test.ts` | Real frontmatter parsing, intent search and prompt formatting assertions; some catalog-count presence checks. |  |
| 4 | agent | 5 | `packages/renderer/src/services/agent/specialists/GeneralistAgent.capability-intent.test.ts` | Pins Boardroom capability-intent boundary: raw utterance used, fails closed without raw task, no snapshot load on enhanced text. |  |
| 4 | infra | 5 | `packages/renderer/src/services/agent/studioRelayHealth.test.ts` | Pure state classifier: idle, live, failing with real cause, stale success downgrade; no mocks, exact outputs. |  |
| 4 | media | 4 | `packages/renderer/src/services/agent/tools/EditDocumentWithAnnotationsTool.test.ts` | Pins no false applied-edit claim, exact spatial prompt formatting and no logging of private instructions. |  |
| 4 | media | 7 | `packages/renderer/src/services/agent/tools/EditImageWithAnnotationsTool.test.ts` | Validates HTTPS-only sources, PNG-only masks, colors, geometry and prompts before provider call; provider mocked. |  |
| 4 | ui | 6 | `packages/renderer/src/services/agent/tools/NotesTools.test.ts` | Real query filtering and snippet-only exposure of note bodies; store mocked; tool reachability checks are presence-style. |  |
| 4 | agent | 3 | `packages/renderer/src/services/agent/tools/SwarmToolsDelegationDepth.test.ts` | Pins delegation depth cap and repeat-target guard via real loop detector; blocks swarm delegation loops. |  |
| 4 | media | 7 | `packages/renderer/src/services/agent/tools/VideoProjectTools.test.ts` | Checks render/clip mutations on real project state, rejects wrong project and invalid tracks. |  |
| 4 | media | 3 | `packages/renderer/src/services/agent/tools/__tests__/MediaTools.audioDna.test.ts` | Checks savedToProject flag truthfully tracks project write success and skips save without project. |  |
| 4 | media | 13 | `packages/renderer/src/services/agent/tools/__tests__/MockupMerchandise.test.ts` | Pins fidelity clause, no silent fallback on unresolved artwork, elided payloads ignored. |  |
| 4 | media | 30 | `packages/renderer/src/services/agent/tools/__tests__/VideoTools.test.ts` | Validates duration, aspect, resolution, base64 and index inputs and rejects non-canonical masters before generation. |  |
| 4 | ui | 3 | `packages/renderer/src/services/agent/tools/__tests__/navigationOutcome.test.ts` | Pins navigation success only after async module change settles, and failure when unsaved-changes prompt declined. |  |
| 4 | agent | 4 | `packages/renderer/src/services/agent/truthOverclaimReporter.test.ts` | Checks cooldown dedupe, visible warning on GitHub sync failure, and swallowed pipeline errors; callable mocked. |  |
| 4 | media | 1 | `packages/renderer/src/services/audio/AudioContextManager.test.ts` | State machine test: playing audio keeps context alive when hidden, idle suspends and resumes on return. |  |
| 4 | media | 3 | `packages/renderer/src/services/audio/AudioMatchEngine.test.ts` | Checks provider evidence aggregation, exact-fingerprint adaptation, and self-match exclusion on real engine logic. |  |
| 4 | media | 7 | `packages/renderer/src/services/audio/AudioService.test.ts` | Checks stop and mute settle all queued playback promises and detach stale handlers; Audio element mocked at boundary. |  |
| 4 | media | 8 | `packages/renderer/src/services/brand/AestheticVisionEngine.test.ts` | Checks identity fields reach the vision prompt, severity coercion to warning, and unreadable verdict throws. |  |
| 4 | media | 2 | `packages/renderer/src/services/brand/BrandComplianceProbe.test.ts` | Verifies logo probe returns null when judge selects none and maps chosen candidate box to normalized coordinates. |  |
| 4 | media | 26 | `packages/renderer/src/services/brand/BrandComplianceService.test.ts` | Pins deltaE color rule, safe-zone logo check, scoring math, aesthetic merge, and DEC-6 override gate on real outputs. |  |
| 4 | media | 24 | `packages/renderer/src/services/brand/ColorExtraction.test.ts` | Checks CIEDE2000 against published reference vectors, Lab conversion, and median-cut quantization outputs. |  |
| 4 | media | 10 | `packages/renderer/src/services/canvas/__tests__/ArtworkGeometry.test.ts` | Pins export dimension bounds, transform, alpha-bounds, alignment and rotation geometry with exact expected numbers. |  |
| 4 | media | 6 | `packages/renderer/src/services/canvas/__tests__/ArtworkPixels.test.ts` | Pins mask alpha preservation, neutral RGB identity, exposure, saturation, and grain determinism on pixel outputs. |  |
| 4 | media | 3 | `packages/renderer/src/services/canvas/__tests__/CutGraph.test.ts` | Checks max-flow and returned labels against brute-force minimum cut on 100 seeded random graphs. |  |
| 4 | ui | 7 | `packages/renderer/src/services/canvas/__tests__/CutoutPreviewGeometry.test.ts` | Pins exact zoom, pointer-to-source mapping and clamping math for cutout preview across viewport changes. |  |
| 4 | media | 7 | `packages/renderer/src/services/canvas/__tests__/GrabCut.test.ts` | Asserts segmentation outputs for keep/remove strokes, base mask preservation, and dimension rejection on real pixels. |  |
| 4 | media | 5 | `packages/renderer/src/services/canvas/__tests__/PsdExportService.test.ts` | Round-trips PSD layer order, opacity, visibility, blend mode and geometry; rejects oversized exports before allocation. |  |
| 4 | other | 3 | `packages/renderer/src/services/catalog/SemanticCatalogFilterService.test.ts` | Checks batching past twenty tracks, id filtering, no-match vs fallback status, and abort stopping later batches. |  |
| 4 | other | 7 | `packages/renderer/src/services/commands/EntryCommandRegistry.test.ts` | Checks unique slash ids, workflow and domain mapping, alias resolution, and reserved built-in override rejection. |  |
| 4 | agent | 12 | `packages/renderer/src/services/creative/__tests__/IntelligencePromptService.test.ts` | Checks classifier evidence and confidence wording reach prompt, plus empty-output fallbacks and brand context injection. |  |
| 4 | ui | 7 | `packages/renderer/src/services/dashboard/DashboardService.test.ts` | Pins word-count filtering, video seconds, weekly activity date math, sales cache and fallback behaviour. |  |
| 4 | media | 4 | `packages/renderer/src/services/distribution/AudioQCService.test.ts` | Real QC rules on sample rate, duration and clipping asserted by error code; buffer is a stub |  |
| 4 | media | 13 | `packages/renderer/src/services/export/__tests__/SmartCrop.test.ts` | Pure crop geometry: face anchoring, edge clamping, malformed-anchor fallback, aspect-change threshold |  |
| 4 | media | 14 | `packages/renderer/src/services/image/maskedTextEdit.test.ts` | Real text-candidate extraction, mask bounds, contrast and glyph coverage checks on pixel arrays. |  |
| 4 | media | 7 | `packages/renderer/src/services/image/scopedEditPixels.test.ts` | Masked compositing keeps unmarked pixels intact, blends edges, and rejects empty masks and bad dimensions. |  |
| 4 | media | 17 | `packages/renderer/src/services/image/segmentationGeometry.test.ts` | Contour mapping and invalid-contour rejection plus detection-box order validation; pure geometry with real asserts. |  |
| 4 | agent | 3 | `packages/renderer/src/services/intelligence/Base64PayloadElision.test.ts` | Real string elision incl. 20MB regression guard, multi-export preservation and subthreshold passthrough. |  |
| 4 | agent | 5 | `packages/renderer/src/services/intelligence/RateLimiter.test.ts` | Token-bucket refill, acquire timeout and FIFO ordering with aborted dispatch, under fake timers. |  |
| 4 | ui | 15 | `packages/renderer/src/services/intelligence/VoiceService.dictation.test.ts` | Dictation session state machine: supersession, queued restart after stop, no-speech and aborted errors, result routing. |  |
| 4 | infra | 5 | `packages/renderer/src/services/intelligence/__tests__/QA_Stress.test.ts` | Exercises real RateLimiter and CircuitBreaker state transitions under fake timers with state and call-count asserts. |  |
| 4 | agent | 12 | `packages/renderer/src/services/intelligence/__tests__/RemoteIntelligenceConfig.test.ts` | Real model override parsing, malformed-schema fallback, capability routing and prototype-key rejection; pricing checks real. |  |
| 4 | agent | 4 | `packages/renderer/src/services/intelligence/context/ContextManager.keeper.test.ts` | Asserts exact survivors of token-budget truncation: anchor kept, middle dropped, system-weight and impossible-squeeze cases. |  |
| 4 | agent | 1 | `packages/renderer/src/services/intelligence/context/Keeper_EndToEnd.test.ts` | Asserts truncated prompt keeps system prompt, anchor and recency, and that disk save keeps all 102 messages. |  |
| 4 | agent | 33 | `packages/renderer/src/services/intelligence/generators/thinkingConfig.test.ts` | Pins thinking-level normalization per model, budget removal, rejection of invalid levels and no input mutation. |  |
| 4 | ui | 4 | `packages/renderer/src/services/keyboard/GlobalKeyboardOrchestrator.test.ts` | Real dispatch behaviour: duplicate-id cleanup safety, IME composition passthrough, newest modal Escape priority. |  |
| 4 | other | 5 | `packages/renderer/src/services/marketing/CampaignIntelligenceService.launchKit.test.ts` | Pins variant selection excluding rejected or regressed cuts, X 280-char limit, UTM attribution and schema validity. |  |
| 4 | media | 6 | `packages/renderer/src/services/media/inspectImageMetadata.test.ts` | Byte-level DPI and EXIF/JFIF parsing with truncated-input robustness, asserting real outputs |  |
| 4 | ui | 4 | `packages/renderer/src/services/moments/momentLedger.test.ts` | Real threshold-crossing and dedupe state logic per uid and campaign |  |
| 4 | other | 2 | `packages/renderer/src/services/notifications/PushNotificationService.test.ts` | Pins unsubscribe race during lazy init and token reported success only after save |  |
| 4 | agent | 6 | `packages/renderer/src/services/persona/PersonaAgentResponseService.test.ts` | Pins passthrough for failed, tool-bearing, and unbacked responses plus fader fallback |  |
| 4 | agent | 9 | `packages/renderer/src/services/persona/PersonaPromptCompiler.test.ts` | Validates fader input and checks style output is free of verdict language at extremes |  |
| 4 | agent | 14 | `packages/renderer/src/services/persona/PersonaResponseService.test.ts` | Verdict schema validation, verdict immutability across styling, and telemetry binding with failure path |  |
| 4 | media | 13 | `packages/renderer/src/services/print/__tests__/PrintSpec.test.ts` | Print DPI, bleed and upscale verdict algorithm asserted on exact computed outputs |  |
| 4 | media | 12 | `packages/renderer/src/services/print/__tests__/dpiMetadata.test.ts` | Byte-exact PNG pHYs and JFIF density injection verified by CRC and stream layout |  |
| 4 | infra | 27 | `packages/renderer/src/services/remote/__tests__/StudioExecutorCore.test.ts` | Serialises command execution, lease claim, watchdog lock and listener recovery under fake timers |  |
| 4 | media | 12 | `packages/renderer/src/services/remote/__tests__/editorImportPlan.test.ts` | Routing rules plus rejection of non-secure, blob and data source URLs and declined navigation |  |
| 4 | infra | 8 | `packages/renderer/src/services/remote/relayRequestControl.test.ts` | Exercises presence publish backoff state machine and SingleFlight sharing and rejection recovery with exact boundaries |  |
| 4 | infra | 8 | `packages/renderer/src/services/rights/HostedRightsConnectionLifecycle.test.ts` | Pure connection state machine: single pending attempt, stale socket and post-close transitions rejected |  |
| 4 | media | 2 | `packages/renderer/src/services/storage/dataUrlDecoding.test.ts` | Real byte-exact base64 decoding and rejection of malformed base64 before persisting artwork |  |
| 4 | media | 3 | `packages/renderer/src/services/storage/mediaUrlToBlob.test.ts` | Documented ISSUE-1708 regression: data URLs decoded locally, fetch failures reported with real outputs |  |
| 4 | agent | 25 | `packages/renderer/src/services/timeline/TimelineOrchestratorService.test.ts` | Real campaign state transitions, phase skipping, progress math and due-milestone detection over mocked Firestore |  |
| 4 | media | 11 | `packages/renderer/src/services/typography/__tests__/TextVectorRenderer.test.ts` | Golden numeric path output, tracking, alignment, kerning and non-Latin rejection on a constructed font. |  |
| 4 | media | 10 | `packages/renderer/src/services/upscale/PrintPreparationControl.test.ts` | Pure print request binding and terminal-receipt policy; cancelled crops must not produce output. |  |
| 4 | media | 9 | `packages/renderer/src/services/upscale/__tests__/UpscalerService.test.ts` | Facade error reasons, model fallback and cancel contract against a fake bridge; structural only. |  |
| 4 | media | 11 | `packages/renderer/src/services/upscale/__tests__/enhancedTilePixels.test.ts` | Exact byte packing, rounding and rejection of bad tile sizes and out-of-range color values. |  |
| 4 | media | 5 | `packages/renderer/src/services/upscale/__tests__/runPrintStage.test.ts` | Real promise, abort and timeout lifecycle; uses 10ms real timers so timing-sensitive. |  |
| 4 | media | 4 | `packages/renderer/src/services/video/LensVeoAssetIntegrity.test.ts` | Real HEAD-check guard on completed jobs, signed-URL refresh propagation and quality retention under fake timers. |  |
| 4 | media | 3 | `packages/renderer/src/services/video/LensVeoFlashProRace.test.ts` | Subscription ignores stale Flash after Pro and isolates concurrent job resolutions; real state logic. |  |
| 4 | media | 5 | `packages/renderer/src/services/video/LocalVideoProjectRenderer.cloud.test.ts` | Cloud render flow over injected deps: receipt contents, failed job records nothing, polling and sign-in guard. |  |
| 4 | media | 3 | `packages/renderer/src/services/video/LocalVideoProjectRenderer.test.ts` | Electron render receipt shape, editor-chosen output path honored, empty project rejected before render. |  |
| 4 | media | 11 | `packages/renderer/src/services/video/VideoGenerationService.schema.test.ts` | Real Zod input validation, retired model rejected before cost reservation, GA ID normalization. |  |
| 4 | media | 8 | `packages/renderer/src/services/video/__tests__/MotionPresets.test.ts` | Geometry invariants (anchors, monotone dolly, overscan bounds) with real math; preset snapshot is weak. |  |
| 4 | media | 1 | `packages/renderer/src/services/video/__tests__/SceneExtensionService.test.ts` | Checks segment count, chained last-frame inputs and call sequencing; private frame extraction stubbed. |  |
| 4 | media | 2 | `packages/renderer/src/services/video/__tests__/VideoIngestionPipeline.test.ts` | Asserts real snapping and frame-duration math on resulting store clip state; only two tests. |  |
| 4 | media | 2 | `packages/renderer/src/services/video/nle/MasterAudioClock.test.ts` | Checks PTS math across play, pause and seek against a stubbed audio clock. |  |
| 4 | media | 4 | `packages/renderer/src/services/video/nle/NLEMediaProbeService.test.ts` | Verifies probe-to-metadata mapping, caching and keyframe snapping for seeks. |  |
| 4 | media | 6 | `packages/renderer/src/services/video/nle/VideoTrackDecoder.test.ts` | Checks ring-buffer eviction, tolerance lookup and frame close to prevent leaks. |  |
| 4 | media | 2 | `packages/renderer/src/services/video/nle/WebGL2Compositor.test.ts` | Pins VideoFrame.close on success, upload failure and after dispose to prevent GPU leaks. |  |
| 4 | media | 10 | `packages/renderer/src/services/video/webPreviewCompiler.test.ts` | Checks HTML rewrite, blob retention/revoke window, fail-loud on compiler drift, validation errors. |  |
| 4 | ui | 9 | `packages/renderer/src/utils/colorUtils.test.ts` | Real parse, fallback and determinism assertions; regression is documented but low stakes. |  |
| 4 | ui | 5 | `packages/renderer/src/utils/downloadFilename.test.ts` | Magic-byte and MIME-driven extension logic asserted on concrete outputs; pure and deterministic. |  |
| 4 | other | 9 | `packages/renderer/src/utils/textChunker.test.ts` | Exercises paragraph and sentence chunking algorithm with concrete chunk outputs across size limits. |  |
| 4 | infra | 8 | `packages/rights-session-broker/src/sessionResources.test.ts` | Checks listener release, idempotent stop, timer expiry and cleanup-error isolation with fake timers. |  |
| 4 | media | 3 | `packages/video-compiler/src/beatSnapTimeline.test.ts` | Asserts bar-aligned segment durations, xfade offsets, total length, and exact FFmpeg filter cascade output. |  |
| 4 | media | 4 | `packages/video-compiler/src/nleFFmpegCompiler.test.ts` | Asserts real filtergraph output: input dedup, trim, overlay window, audio gain, muted fallback, and export flags. |  |
| 4 | media | 12 | `packages/video-compiler/src/nleMediaProbe.test.ts` | Exercises VFR detection, keyframe search, and transcode recommendations on probe inputs with exact outputs. |  |
| 4 | media | 4 | `packages/video-compiler/src/nleProjectBridge.test.ts` | Round-trips project to AST and back, checking rational PTS, source trim, and speed-scaled durations. |  |
| 4 | media | 14 | `packages/video-compiler/src/nleTimelineMath.test.ts` | Verifies rational-time arithmetic, frame snapping, split and ripple-edit outputs, and errors on invalid input. |  |
| 4 | agent | 5 | `packages/video-compiler/src/omniFlashValidator.test.ts` | Checks continuity scoring, boundary-lock plan, and fenced-JSON parsing, with fetch mocked only at the I/O edge. |  |

## Tier D

| Score | Area | Cases | File | Reviewer note | Cited in |
|---|---|---|---|---|---|
| 3 | infra | 7 | `packages/firebase/src/__tests__/health_check_workflow.test.ts` | Real npm pack lock check is useful; most other cases only grep YAML and package.json text. | OPEN_ISSUES_V4.md |
| 3 | infra | 12 | `packages/firebase/src/devops/agentToolsCallableParity.test.ts` | Static callable-export parity check is useful; operation tests mostly assert hardcoded mock returns. | OPEN_ISSUES_V4.md |
| 3 | media | 6 | `packages/firebase/src/functions/creative/__tests__/mediaProvider.test.ts` | Tiny provider selector; pins Vertex-only policy in production, the rest is trivial env-default checks. | OPEN_ISSUES_V4.md |
| 4 | media | 5 | `packages/firebase/src/functions/video/alignSessionMaster.test.ts` | Cross-owner denial, completed-session gate, alignment receipt reuse and worker request shape asserted on results. | OPEN_ISSUES_V4.md |
| 4 | infra | 27 | `packages/main/src/services/SchedulerService.test.ts` | Fake-timer lifecycle: register, fire, once-disable, handler errors, persistence; built-in schedule constants partly restated. | OPEN_ISSUES_V4.md |
| 4 | media | 3 | `packages/renderer/src/components/shared/GlobalDropZone.test.tsx` | Real drop handling: progress to 100, blob URL upload path, open dialogs keep their drops. | OPEN_ISSUES_V4.md |
| 4 | ui | 6 | `packages/renderer/src/core/components/MobileTabBar.test.tsx` | Asserts feature-flag and org-access visibility decisions and that taps call setModule with the right destination. | OPEN_ISSUES_V4.md |
| 3 | ui | 16 | `packages/renderer/src/core/components/RightPanel.test.tsx` | Real DOM width var set/cleared and streaming scroll checks; rest is tab-click wiring with mocked store and children | OPEN_ISSUES_V4.md |
| 4 | ui | 10 | `packages/renderer/src/core/hooks/useOnboardingRouting.test.ts` | Routing decisions for new, returning, skipped, founder-preview and deep-link cases on a real zustand store | OPEN_ISSUES_V4.md |
| 4 | ui | 22 | `packages/renderer/src/hooks/useURLSync.test.ts` | Real URL-to-store sync transitions asserting navigate/setModule/setTab outputs; store mocked at boundary. | OPEN_ISSUES_V4.md |
| 4 | ui | 20 | `packages/renderer/src/modules/boardroom/components/BoardroomBrowserView.test.tsx` | Native attach/detach lifecycle, stale-response discard, pin gating, history and iframe hardening asserted via calls. | OPEN_ISSUES_V4.md |
| 3 | ui | 4 | `packages/renderer/src/modules/boardroom/components/BoardroomConversationPanel.performance.test.tsx` | Render-count memoization checks during streaming; guards perf regression, not a costly correctness bug. | OPEN_ISSUES_V4.md, boardroom-completion-runbook-2026-11-21.md |
| 4 | ui | 3 | `packages/renderer/src/modules/boardroom/components/BoardroomWorkbenchView.test.tsx` | Async read race handling, retry on failure and empty-document state asserted on rendered outcomes. | OPEN_ISSUES_V4.md |
| 4 | agent | 4 | `packages/renderer/src/modules/boardroom/components/LivingPlansTracker.test.tsx` | Pins double-approve guard, confirm-before-cancel, and bounded subscription limit with service calls asserted. | OPEN_ISSUES_V4.md |
| 3 | ui | 1 | `packages/renderer/src/modules/boardroom/components/MobileParticipantDrawer.test.tsx` | Single test pins manager-only filtering and status derivation; rest is rendered-text presence. | OPEN_ISSUES_V4.md |
| 4 | ui | 11 | `packages/renderer/src/modules/boardroom/components/ParticipantSelector.test.tsx` | Seat layout geometry checked for non-overlap and ring counts; plus solo-vs-toggle and worker routing logic. | OPEN_ISSUES_V4.md |
| 4 | agent | 4 | `packages/renderer/src/modules/boardroom/components/SwarmCollaborationFeed.test.tsx` | Pins approve and reject handoff state writes the router depends on, and settled UI after rejection. | OPEN_ISSUES_V4.md |
| 3 | media | 7 | `packages/renderer/src/modules/creative/plpBatch.integration.test.ts` | Real batch state checks, but largely repeats plpBatch.test.ts; scenarios 4-5 assert only length or projectId constants. | OPEN_ISSUES_V4.md |
| 3 | media | 2 | `packages/renderer/src/modules/creative/services/CanvasOperationsService.saveBlob.test.ts` | Pins export code path and annotation visibility restore on a hand-built fake canvas; mostly path selection. | OPEN_ISSUES_V4.md |
| 3 | media | 8 | `packages/renderer/src/modules/creative/video/components/BlenderVideoPanel.test.tsx` | Pins no render call without desktop bridge and BPM passed to render; much is class-name and copy presence checks. | OPEN_ISSUES_V4.md |
| 3 | media | 3 | `packages/renderer/src/modules/creative/video/editor/components/TreatmentPicker.test.tsx` | Checks preset expansion into project and clip patches and placeholder no-op; store mocked, rerender check weak. | OPEN_ISSUES_V4.md |
| 4 | media | 5 | `packages/renderer/src/modules/merchandise/components/EnhancedShowroom.test.tsx` | Checks generate gated until upscale completes and enlarged image is the next input. | OPEN_ISSUES_V4.md |
| 3 | data | 2 | `packages/renderer/src/modules/merchandise/components/VersionHistory.test.tsx` | Firestore query boundary mocked; checks version list render and error-with-retry state. | OPEN_ISSUES_V4.md |
| 4 | ui | 2 | `packages/renderer/src/modules/merchandise/templates/DesignTemplates.test.ts` | Bounds invariant over every built-in template after fabric conversion; guards clipping regressions. | OPEN_ISSUES_V4.md |
| 4 | agent | 11 | `packages/renderer/src/modules/mobile-remote/components/AgentChat.test.tsx` | Asserts send gated on upload, draft restore on failure, rating persisted; relay boundary mocked. | OPEN_ISSUES_V4.md |
| 3 | agent | 5 | `packages/renderer/src/modules/onboarding/pages/OnboardingPage.test.tsx` | Profile-readiness gate and multiple-choice follow-up history check; much of file is label presence checks. | OPEN_ISSUES_V4.md |
| 3 | ui | 3 | `packages/renderer/src/modules/workflow/WorkflowLab.test.tsx` | Toggle and auto-open drawer state checked via class names; one real maestroAdapter mapping assertion | OPEN_ISSUES_V4.md |
| 4 | agent | 29 | `packages/renderer/src/modules/workflow/services/WorkflowEngine.test.ts` | Real engine execution: routing, gatekeeper, cache, splits balance, DDEX preflight; I/O services mocked | OPEN_ISSUES_V4.md |
| 4 | agent | 12 | `packages/renderer/src/modules/workflow/services/workflowGenerator.test.ts` | Validates AI-generated graphs (dangling edges, invented jobs, empty result) and subgraph round-trip; only AI boundary mocked | OPEN_ISSUES_V4.md |
| 3 | ui | 5 | `packages/renderer/src/services/__tests__/FileSystemService.error.test.ts` | Branches on error code and anonymous state; assertions are mostly user-facing message substrings | OPEN_ISSUES_V4.md |
| 4 | agent | 3 | `packages/renderer/src/services/agent/CapabilitySnapshotService.cache.test.ts` | Asserts request deduplication, expiry refetch and no caching of failures via call counts and resulting status. | OPEN_ISSUES_V4.md |
| 4 | agent | 10 | `packages/renderer/src/services/agent/__tests__/conversationMode.qa.test.ts` | Real BaseAgent delegation enforcement: blocks direct, cross-department, and boardroom violations before runAgent runs. | OPEN_ISSUES_V4.md |
| 4 | agent | 65 | `packages/renderer/src/services/agent/a2a/CardRegistry.test.ts` | Validates every registered agent card against the schema, a real build-time contract gate. | AGENT_ELEVATION_CHECKLIST.md |
| 4 | agent | 5 | `packages/renderer/src/services/agent/boardroomLeaseRecovery.test.ts` | Real lease recovery state: orphan release once, never for live runs, retry after failure. | OPEN_ISSUES_V4.md |
| 4 | agent | 4 | `packages/renderer/src/services/agent/boardroomWorkspaceActions.test.ts` | Pins that a stale-revision action never writes to studio or preview state after control changes. | OPEN_ISSUES_V4.md |
| 3 | agent | 2 | `packages/renderer/src/services/agent/components/ContextPipeline.perf.test.ts` | Pins no fallback chaining on timeout with mocked I/O; first test relies on a real 20ms sleep. | OPEN_ISSUES_V4.md |
| 4 | agent | 3 | `packages/renderer/src/services/agent/components/ContextPreparation.test.ts` | Real stage budget and Stop fencing with fake timers; asserts stalled stage named and later stages never run. | OPEN_ISSUES_V4.md |
| 4 | ui | 2 | `packages/renderer/src/services/agent/galleryAssets.test.ts` | Asserts manifest ordering, 20-item cap and alias-to-item mapping on real helper output; latest-item selection covered. | OPEN_ISSUES_V4.md |
| 3 | agent | 4 | `packages/renderer/src/services/agent/governance/__tests__/MultiTurnAutorater.test.ts` | Truncation and control-char stripping are real; pass-through and null-on-failure tests only assert mock returns | OPEN_ISSUES_V4.md |
| 4 | agent | 37 | `packages/renderer/src/services/agent/guardrails/JevGuardrailService.test.ts` | Parser contract, budget settlement and reservation, claim replacement, fallback on proxy failure; transport mocked at boundary | OPEN_ISSUES_V4.md |
| 4 | media | 13 | `packages/renderer/src/services/agent/tools/StorageTools.test.ts` | Real list/search logic over assets; pins base64 payload omission and alias ids; I/O mocked. | OPEN_ISSUES_V4.md |
| 3 | agent | 2 | `packages/renderer/src/services/agent/utils/socialPleasantry.test.ts` | Simple greeting classifier with fixed positive and negative examples; no mocks, shallow but real boundary cases. | OPEN_ISSUES_V4.md |
| 4 | agent | 8 | `packages/renderer/src/services/commands/EntryCommandService.test.ts` | Checks command routing, contact-method gating, and merch compile with approval text; store and services mocked. | OPEN_ISSUES_V4.md |
| 3 | ui | 3 | `packages/renderer/src/services/dashboard/AnalyticsService.test.ts` | Zero-state mapping on missing doc and parsed revenue; most of file is Firestore and callable plumbing. | OPEN_ISSUES_V4.md |
| 4 | media | 18 | `packages/renderer/src/services/image/__tests__/ImageResolutionNormalization.test.ts` | Resolution-string normalizer table: video-style, case, unknown defaults and print sizes asserted on outputs. | OPEN_ISSUES_V4.md |
| 3 | data | 8 | `packages/renderer/src/services/ingestion/WhiteGloveIngestionService.test.ts` | Real asset classification and size gate; pause/resume/cancel tests only check mock function calls. | OPEN_ISSUES_V4.md |
| 4 | agent | 3 | `packages/renderer/src/services/intelligence/generationPacing.test.ts` | Pins client rate limiter to shared server burst and window limits using fake timers and sliding-window admission check. | OPEN_ISSUES_V4.md |
| 4 | agent | 9 | `packages/renderer/src/services/intelligence/generators/HighLevelAPI.test.ts` | Real JSON extraction from fenced, commented and malformed model output, with undefined and fallback-to-empty checks. | OPEN_ISSUES_V4.md |
| 3 | data | 6 | `packages/renderer/src/services/storage/repository.test.ts` | Asserts user-scoped storage paths and merge writes against mocked Firestore and IDB calls | OPEN_ISSUES_V4.md |
| 4 | media | 6 | `packages/renderer/src/services/typography/__tests__/FontLibrary.test.ts` | Parses a real constructed font and checks persistence, format, size limit and extension rejection. | OPEN_ISSUES_V4.md |
| 4 | media | 12 | `packages/renderer/src/services/upscale/__tests__/PrintReadyUpscaleService.test.ts` | Geometry planner with named #418 regression and exact pass/size outputs; no pixels or service exercised. | OPEN_ISSUES_V4.md |
| 4 | media | 3 | `packages/renderer/src/services/video/DesktopRenderRelayService.test.ts` | Queue state flow over injected deps: fails job on render error, never completes it, no-op when queue empty. | OPEN_ISSUES_V4.md |
| 4 | media | 5 | `packages/renderer/src/services/video/nle/NLEPreviewAudio.test.ts` | Asserts sync thresholds, fades, LRU eviction and scheduled start offsets on real computations. | OPEN_ISSUES_V4.md |
| 3 | ui | 3 | `packages/renderer/src/styles/scrollbarClasses.test.ts` | Scans source for undefined scrollbar classes (ISSUE-1729); CSS checks are presence-only string matches. | OPEN_ISSUES_V4.md |
| 3 | data | 2 | `packages/renderer/src/utils/accountStub.test.ts` | Small classifier for whether an account record is a stub; real decision with few cases. | OPEN_ISSUES_V4.md |
| 4 | ui | 4 | `packages/renderer/src/utils/download.test.ts` | Checks download skipped on bad response, data-URI conversion and deferred blob revoke. | OPEN_ISSUES_V4.md |
