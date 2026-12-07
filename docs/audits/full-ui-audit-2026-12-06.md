# Full UI audit — 2026-12-06 (first pass)

Issues live in `.agent/test_ledger/OPEN_ISSUES_V4.md` (ISSUE-1796 to ISSUE-1812, plus new evidence on ISSUE-1695 and ISSUE-1437). This file holds the run header, the coverage ledger, the feature map and the fix order.

## Run header

- **Environment:** production. Studio `https://app.indii.music`, build `50da9372b` (the same commit as `main`). Landing `https://indii.music` (build id not exposed).
- **Account:** the owner's account, already signed in to the browser. It was not created during this run, and the plan the product shows was not recorded.
- **Browser:** Chromium in the Claude desktop browser pane, at 1440×900 and 375×812. The pane ran in the background, so load times are indicative only.
- **How screens were read:** each screen was opened by address, left to settle, then read with read-only page scripts (headings, tabs, controls, failed requests) and a console check. A probe string was held in the tab's session storage during the run and removed at the end. Nothing was created, submitted, generated or paid for. One analytics event (`founder_checkout_viewed`) fired when the checkout screen was opened.
- **Depth:** view only, apart from opening and closing the command menu. No screen is marked PASS. This is an observation pass and is not real-user acceptance evidence under `.agent/REAL_USER_AUTHENTICITY.md`.
- **Blocked:** first-run and empty states (needs a new account: password and email code are the owner's to enter, and the browser would have to sign out); investor portal (needs an investor account); signing page (needs a signing link); admin dashboard, desktop app and mobile app (not reachable from this session); `/record` (founder domain only).
- **Stopped at:** phone width after 15 modules, when the phone chat page left the browser pane timing out. Tabs inside modules and all 77 overlay components are not started.

## Coverage ledger

Status: FAIL = a defect was seen on it. VIEWED = opened and read, nothing wrong seen at that depth, not exercised (so not a PASS). EXERCISED = controls were used. BLOCKED = needs something this run did not have. UNAVAILABLE = switched off on production. NOT STARTED = not opened yet.

### Studio modules (46)

| Module id | Name | Nav | Desktop | Phone | Status | What is there / notes |
|---|---|---|---|---|---|---|
| `dashboard` | Home | Tools | viewed | viewed | VIEWED | Home with widget dashboard (7 active widgets), Add Widget, Agent Canvas toggle |
| `creative` | Creative Director | Manager's Office | viewed | viewed | VIEWED | Creative Director / Studio; 94 controls, 1 without a name |
| `legal` | Legal | Departments | viewed | viewed | VIEWED | Tabs: My Contracts, Contract Analysis, DMCA Notices, Claims Inbox, Creator Protection, Find Counsel (tabs not opened) |
| `marketing` | Marketing | Departments | viewed | viewed | VIEWED | Tabs: Departments, Brand, Publicist, Social, CRM, Analytics; campaign dashboard. Console noise ISSUE-1811 |
| `workflow` | Workflow Lab | Intelligence & Automations | viewed | viewed | VIEWED | Workflow Lab builder canvas |
| `knowledge` | Knowledge Base | Intelligence & Automations | viewed | viewed | FAIL | Documents and Notes tabs; slow list and 503 from the files request — ISSUE-1800 |
| `road` | Road/tour | Manager's Office | viewed | viewed | VIEWED | Tour parameters, map, route draft |
| `social` | Social Media | hidden: folded into Marketing Department | viewed | not started | VIEWED | Instagram business account panel and content calendar |
| `brand` | Brand Manager | hidden: folded into Marketing Department | viewed | not started | VIEWED | Brand Manager: Identity Core |
| `campaign` | Campaign Manager | hidden: duplicate of Marketing Department | viewed | not started | VIEWED | Same Campaign Dashboard as Marketing (hidden duplicate, ISSUE-1436) |
| `publicist` | Publicist | hidden: folded into Marketing Department | viewed | not started | FAIL | Contacts and campaigns reads denied — ISSUE-1798; 2 controls without a name |
| `publishing` | Publishing | Departments | viewed | viewed | FAIL | Catalogue lists a release; releases read denied — ISSUE-1695 (existing, re-observed) |
| `finance` | Finance | Departments | viewed | viewed | FAIL | Tabs: Overview, Spending, Royalties, Compliance & Tools, Merch. Phone header overlap — ISSUE-1801; console noise ISSUE-1811 |
| `licensing` | Licensing | Departments | viewed | viewed | FAIL | Tabs: Licensing Overview, Sync Catalog Search, Brief Matcher, Micro-Licensing. Reads fail, shown as empty — ISSUE-1799 |
| `onboarding` | Onboarding | hidden: onboarding flow | viewed | not started | VIEWED | Onboarding conversation and Core Identity checklist (shown to an already-onboarded account) |
| `select-org` | Select Organization | hidden: organization selection flow | viewed | not started | UNAVAILABLE | Dev-only flag off on production; shows the "in development" notice — ISSUE-1437 |
| `agent` | Booking Agent | Manager's Office | viewed | viewed | FAIL | Desktop: The Scout venue search. Phone: conductor chat under the Booking Agent title — ISSUE-1796, ISSUE-1797, ISSUE-1810 |
| `distribution` | Distribution | Departments | viewed | viewed | FAIL | Tabs: New Release, Catalogue, Analytics, Authority, Keys, Pre-Flight Audio, Transmissions. Phone header overlap — ISSUE-1801; raw file control — ISSUE-1808 |
| `files` | Files | Tools | viewed | viewed | VIEWED | Asset library with type filters; long file names truncated |
| `merch` | Merchandise | Departments | viewed | viewed | VIEWED | MerchPro dashboard, New Design |
| `marketplace` | Marketplace | Tools | viewed | not started | UNAVAILABLE | Marketplace flag off; "in development" notice — ISSUE-1437 |
| `observability` | Observability | hidden: internal ops dashboard | viewed | not started | VIEWED | Founder telemetry: performance monitoring, request tracing, cost circuit breaker (internal) |
| `history` | History | Tools | viewed | not started | FAIL | Activity list; 50 of 103 buttons without a name — ISSUE-1802. Phone load exceeded the 50s limit after the chat page |
| `notes` | Notes | hidden: folded into Knowledge Base | viewed | not started | FAIL | Notes list and editor; heading shows "notes" — ISSUE-1805 |
| `debug` | Debug | Tools | viewed | not started | UNAVAILABLE | Dev-only flag off; "in development" notice — ISSUE-1437 |
| `investor` | Investor | hidden: investor deep link | viewed | not started | BLOCKED | "Investor portal unavailable" gate for this account; needs an investor account |
| `capture` | Capture | hidden: standalone capture deep link | viewed | not started | UNAVAILABLE | Dev-only flag off; "in development" notice — ISSUE-1437 |
| `memory` | Memory | hidden: folded into Knowledge Base (dev) | viewed | not started | UNAVAILABLE | Dev-only flag off; "in development" notice although the registry says the deep link works — ISSUE-1437 |
| `settings` | Settings | Tools | viewed | not started | VIEWED | Profile, founding-member card and settings sections |
| `mobile-remote` | Mobile Remote | hidden: phone remote shell (/remote) | viewed | not started | VIEWED | indiiCONTROLLER remote shell (9 controls); viewed at desktop width only |
| `analytics` | Analytics | hidden: folded into Marketing Department | viewed | not started | VIEWED | Growth Intelligence with tracked releases; needed about 10s to load |
| `desktop` | Desktop | hidden: desktop shell | viewed | not started | UNAVAILABLE | Dev-only flag off; "in development" notice; heading shows "desktop" — ISSUE-1805 |
| `founders-checkout` | Back the Vision | hidden: dedicated founders CTA | viewed | not started | VIEWED | Secure Founder Access: two paths shown. Payment not exercised |
| `founders-portal` | Founder Portal | hidden: post-checkout deep link | viewed | not started | VIEWED | Download indii: Downloads and Inbox |
| `sign` | Sign Split Sheet | hidden: single-use signing link (/sign#t=…) | viewed | not started | BLOCKED | "Invalid signing link" without a token; needs a real signing link |
| `collaborations` | Your Split Sheets | hidden: collaborator page, reached after signing (/collaborations) | viewed | not started | VIEWED | Your split sheets and payout account setup |
| `founders-recognition` | Founders | Founders | viewed | not started | VIEWED | Meet the Founders |
| `video-popout` | Video Popout | hidden: video popout window | viewed | not started | BLOCKED | Needs a parent video editor; heading shows "video-popout" — ISSUE-1805 |
| `registration` | Registration Center | Departments | viewed | viewed | VIEWED | Registration Center; "no tracks in your catalog yet" with two actions |
| `security` | Security Center | Departments | viewed | not started | VIEWED | Security Center: access control, API credentials, audit trail, agent encryption |
| `devops` | DevOps | hidden: internal ops dashboard | viewed | not started | VIEWED | DevOps Command Center with a production release runner (internal; nothing run) |
| `screenwriter` | Screenwriter | Tools | viewed | not started | VIEWED | Screenwriter and storyboard planner |
| `crm` | CRM | hidden: folded into Marketing Department | viewed | not started | VIEWED | Superfan CRM: campaign and drop cards |
| `raw-converter` | RAW Converter | Tools | viewed | not started | UNAVAILABLE | RAW Converter flag off; "in development" notice — ISSUE-1437 |
| `project-canvas` | Project Canvas | Tools | viewed | not started | VIEWED | Project Canvas (empty canvas with toolbar) |
| `meeting-rooms` | Meeting Rooms | Intelligence & Automations | viewed | not started | VIEWED | Project Meeting Rooms empty state with create action |

### Legacy addresses (11)

| Address | Opens | Status |
|---|---|---|
| `/controller` | `mobile-remote` | NOT STARTED |
| `/remote` | `mobile-remote` | NOT STARTED |
| `/social-media` | `social` | NOT STARTED |
| `/socials` | `social` | NOT STARTED |
| `/video` | `creative` | NOT STARTED |
| `/video-producer` | `creative` | NOT STARTED |
| `/video-studio` | `creative` | NOT STARTED |
| `/creative-director` | `creative` | NOT STARTED |
| `/knowledge-base` | `knowledge` | NOT STARTED |
| `/audio-analyzer` | `distribution` | NOT STARTED |
| `/format-foundry` | `finance` | FAIL — opens Finance but keeps the old address, ISSUE-1806 |

### Studio shell surfaces

| Surface | Status | Notes |
|---|---|---|
| Sidebar | VIEWED | All groups listed; label "Agent Canvas" clipped — ISSUE-1809 |
| Cmd+K command menu | EXERCISED | Opens from the sidebar, focus lands in the search box, eight groups listed, Esc closes. Items not run |
| Right panel rail | VIEWED | Expand Panel, Context Controls, Project Assets, Knowledge Base, Artifacts, Approvals, Omni Agent, View Recent Creations (labels only) |
| Mobile tab bar | FAIL | Home, Creative, Chat, Finance, More. Chat points at the Booking Agent module — ISSUE-1796. More menu not opened |
| Phone chat | FAIL | ISSUE-1797, ISSUE-1810 |
| Boardroom | NOT STARTED |  |
| Agent Canvas panel | NOT STARTED |  |
| Chat overlay (desktop) | NOT STARTED |  |
| Quick Notes drawer | NOT STARTED |  |
| Settings modal | NOT STARTED | Settings page viewed; modal not opened |
| New Project modal | NOT STARTED |  |
| Connect Distributor modal | NOT STARTED |  |
| Approval modal | NOT STARTED |  |
| Cost warning modal | NOT STARTED |  |
| Privacy Gate toggle | NOT STARTED | Not toggled |
| Return to HQ | NOT STARTED |  |

### Studio public routes

| Route | Status | Notes |
|---|---|---|
| `/privacy, /legal/privacy` | NOT STARTED |  |
| `/terms, /legal/terms` | NOT STARTED |  |
| `/tax-form-upload` | NOT STARTED |  |
| `/presave/:id` | NOT STARTED | Needs a pre-save id |
| `OAuth callbacks` | NOT STARTED | Reached only from a provider |
| `Unknown address` | FAIL | Silently shows the last module — ISSUE-1806 |

### Landing site routes (16)

| Route | Status | Notes |
|---|---|---|
| `*` | VIEWED | Designed not-found page with three ways out |
| `/` | FAIL | Home viewed at 1024px and 375px: no sideways scroll, no undersized tap targets, entrance animation settles. Console policy block — ISSUE-1804. Sections below the hero not inspected one by one |
| `/accept-invitation` | NOT STARTED |  |
| `/artist-passport` | NOT STARTED |  |
| `/login` | VIEWED | Welcome back: email, password, forgot password, create account (desktop width) |
| `/login-bridge` | NOT STARTED |  |
| `/n/:hook` | NOT STARTED |  |
| `/passport` | VIEWED | "How ready is your music for business?" with one input and Find my next steps. Not submitted |
| `/passport/r/:code` | NOT STARTED |  |
| `/privacy` | VIEWED | Privacy Policy, last updated April 2026 |
| `/record` | BLOCKED | Founder-domain route only; the public domain shows the not-found page, as coded |
| `/reset-password` | VIEWED | Email field and Send Reset Link. Not submitted |
| `/s/:section` | NOT STARTED |  |
| `/signup` | VIEWED | Create account: name, email, password (desktop width). Not submitted |
| `/terms` | VIEWED | Terms of Service, last updated April 2026 |
| `/verify-email` | NOT STARTED |  |

### Other surfaces

| Surface | Status | Notes |
|---|---|---|
| New account: first-run and empty states | BLOCKED | Needs the owner for sign-up |
| `packages/admin-dashboard` | BLOCKED | No reachable address in this session |
| Desktop app (Electron shell) | BLOCKED | Not reachable from this session |
| `mobile/` app | BLOCKED | Not reachable from this session |

### Overlay components (77) — all NOT STARTED

Found by file name (Modal, Dialog, Drawer, Sheet, Wizard). `CallSheetRenderer` matches the pattern but is not an overlay.

| Owner | Components |
|---|---|
| analytics | PlatformWalkthroughModal |
| boardroom | MobileParticipantDrawer |
| creative | BrandAssetsDrawer, DesignHistoryDrawer, FreeMiniCampaignModal, HistoryDrawer, PromptHistoryDrawer, FrameSelectionModal |
| dashboard | NewProjectModal |
| debug | BugReportDialog |
| distribution | ConnectDistributorModal, SubmitReleaseModal |
| finance | ExpenseManualEntryModal, SplitSheetEscrow |
| legal | CopyrightRegistrationModal, SplitSheetGeneratorModal, SplitSheetSigningPanel |
| marketing | CreateCampaignModal, EditableCopyModal, IntelligenceCampaignModal, IntelligenceEnhancePostModal, IntelligenceImageBatchModal |
| marketplace | CreateProductModal |
| meeting-rooms | CreateMeetingRoomModal, MeetingRoomRosterDrawer |
| merchandise | AutonomousGenerationDialog, DropCampaignWizard, ExportDialog |
| mobile-remote | ArtistShareCardModal, CameraViewfinderModal, MobileMileageModal, QuickContactModal |
| notes | QuickNotesDrawer |
| onboarding | OnboardingModal |
| project-canvas | CanvasCommentModal, AddEntityModal, CanvasSnapshotModal, LifecycleTemplateModal, PromoteToWorkflowModal, VersionComparisonModal |
| publicist | CampaignDetailsModal, ContactDetailsModal, CreateCampaignModal, CreateContactModal, PitchDraftingModal, ProTipsModal, ReleaseKitModal |
| publishing | DSRUploadModal, ReleaseWizard, ValidationRequirementsModal |
| registration | RegistrationSheet, RightsCopilotModal, RightsRegistrationWalkthroughModal |
| settings | SettingsModal |
| shared | InstrumentApprovalModal, ShareSheet, AddTaxCollaboratorDialog, AlertDialog, CampaignConfigDialog, ConfirmDialog, CreateCampaignDialog, Modal, PrintSpecDialog, PromptDialog, WalletConnectDialog, ApiKeyErrorModal, ApprovalModal, CallSheetRenderer, CostWarningModal, RightsEditorDialog |
| social | AccountCreationWizard, CreatePostModal, ProductPickerModal |
| touring | DaySheetModal |
| workflow | WorkflowGeneratorModal, WorkflowLoadModal, WorkflowTemplateModal |

## Feature map (what the app does today, from what was on screen)

**Run the business**

- Home (`/dashboard`): Home with widget dashboard (7 active widgets), Add Widget, Agent Canvas toggle
- Finance Department (`/finance`): Tabs: Overview, Spending, Royalties, Compliance & Tools, Merch. Phone header overlap
- Distribution Department (`/distribution`): Tabs: New Release, Catalogue, Analytics, Authority, Keys, Pre-Flight Audio, Transmissions. Phone header overlap
- Publishing Department (`/publishing`): Catalogue lists a release; releases read denied
- Licensing Department (`/licensing`): Tabs: Licensing Overview, Sync Catalog Search, Brief Matcher, Micro-Licensing. Reads fail, shown as empty
- Legal Department (`/legal`): Tabs: My Contracts, Contract Analysis, DMCA Notices, Claims Inbox, Creator Protection, Find Counsel (tabs not opened)
- Registration Center (`/registration`): Registration Center; "no tracks in your catalog yet" with two actions
- Your Split Sheets (`/collaborations`): Your split sheets and payout account setup

**Promote**

- Marketing Department (`/marketing`): Tabs: Departments, Brand, Publicist, Social, CRM, Analytics; campaign dashboard
- Brand Manager (`/brand`): Brand Manager: Identity Core
- Publicist (`/publicist`): Contacts and campaigns reads denied
- Social Media Department (`/social`): Instagram business account panel and content calendar
- CRM (`/crm`): Superfan CRM: campaign and drop cards
- Analytics (`/analytics`): Growth Intelligence with tracked releases; needed about 10s to load
- Campaign Manager (`/campaign`): Same Campaign Dashboard as Marketing (hidden duplicate, ISSUE-1436)

**Make**

- Creative Director (`/creative`): Creative Director / Studio; 94 controls, 1 without a name
- Screenwriter (`/screenwriter`): Screenwriter and storyboard planner
- Project Canvas (`/project-canvas`): Project Canvas (empty canvas with toolbar)
- Art & Merch Dept (`/merch`): MerchPro dashboard, New Design
- Files (`/files`): Asset library with type filters; long file names truncated

**Tour and book**

- Road/tour (`/road`): Tour parameters, map, route draft
- Booking Agent (`/agent`): Desktop: The Scout venue search. Phone: conductor chat under the Booking Agent title

**Team and memory**

- Workflow Builder (`/workflow`): Workflow Lab builder canvas
- Knowledge Base (`/knowledge`): Documents and Notes tabs; slow list and 503 from the files request
- Notes (`/notes`): Notes list and editor; heading shows "notes"
- Meeting Rooms (`/meeting-rooms`): Project Meeting Rooms empty state with create action
- History & Vault (`/history`): Activity list; 50 of 103 buttons without a name

**Account and access**

- Settings (`/settings`): Profile, founding-member card and settings sections
- Security Agent (`/security`): Security Center: access control, API credentials, audit trail, agent encryption
- Onboarding (`/onboarding`): Onboarding conversation and Core Identity checklist (shown to an already-onboarded account)
- Founders (`/founders-recognition`): Meet the Founders
- Back the Vision (`/founders-checkout`): Secure Founder Access: two paths shown. Payment not exercised
- Founder Portal (`/founders-portal`): Download indii: Downloads and Inbox
- Mobile Remote (`/mobile-remote`): indiiCONTROLLER remote shell (9 controls); viewed at desktop width only

**Internal**

- Observability (`/observability`): Founder telemetry: performance monitoring, request tracing, cost circuit breaker (internal)
- DevOps (`/devops`): DevOps Command Center with a production release runner (internal; nothing run)

Not available on production: Marketplace, RAW Converter, Memory, Capture, Debug, Desktop, organisation selection.

## Gaps

- **Confirmed:** the Booking Agent screen cannot be reached on a phone (ISSUE-1796). Read failures are shown as empty or partial lists in Publicist, Licensing and Publishing (ISSUE-1798, ISSUE-1799, ISSUE-1695). The studio has no not-found screen (ISSUE-1806). Organisation selection, Marketplace, RAW Converter and Memory are switched off on production (ISSUE-1437).
- **Inferred:** 19 backend functions have no caller in any client package, covering print-on-demand ordering, contract analysis, earnings-report ingest, session video edit plans and benchmark reports (ISSUE-1812). Files, History & Vault, Screenwriter and Project Canvas are reachable from the command menu and the phone More menu but have no sidebar entry; ISSUE-1438 made the command menu the place for these, so this is listed for a product decision and not filed.
- **Not yet assessed:** what the landing page promises against what each module delivers, section by section; flows that start but cannot be finished; per-step expectations (search, edit, delete, undo, export). These need the click-through pass.

## Fix order

Every new and re-observed issue from this run, in the order to take them. One branch per batch.

**1. Lists that fail to load and say nothing:** ISSUE-1798, ISSUE-1799, ISSUE-1695, ISSUE-1800

**2. Phone:** ISSUE-1796, ISSUE-1797, ISSUE-1801, ISSUE-1808

**3. Names, labels and headings:** ISSUE-1802, ISSUE-1805, ISSUE-1810, ISSUE-1809

**4. Addresses:** ISSUE-1806

**5. Landing and console:** ISSUE-1804, ISSUE-1811

**6. Tooling and docs:** ISSUE-1803, ISSUE-1807

**7. Product decisions:** ISSUE-1812, ISSUE-1437

## To resume

1. Phone width for the 31 modules not yet viewed, starting at `history` (fix or avoid the phone chat page first; it stalls the tab).
2. Tabs inside each module, in ledger order.
3. The shell surfaces marked NOT STARTED, then the 77 overlay components, module by module.
4. Landing home sections one by one, and the seven landing routes not started.
5. With the owner: a new account for first-run and empty states.

