# Launch accounts and subscriptions readiness (2026-12-05)

**Living plan.** It covers every outside service indii depends on: what each does for us, how the code reaches it, and what must happen before launch. Agent-neutral (Claude, Codex, Gemini/Antigravity, Jules). Update §6 (Current State) before ending any session that touches this work.

**Ground rules.**
- Never paste a key into chat, a doc or a commit.
  - Backend secrets live in Google Secret Manager (`defineSecret` in `packages/firebase/src/config/secrets.ts`).
  - Build-time values live in GitHub Actions secrets (`.github/workflows/deploy.yml`).
- Firebase API keys (`AIza…`) are identifiers, not secrets (CLAUDE.md §3.1).
- How this was gathered (2026-12-05):
  - **Read directly:** `secrets.ts`, all 11 workflows, `.env.example`, `firebase.json`, `.firebaserc`, `electron-builder.json`, package manifests, and 300 CI runs from 2026-11-28 to 2026-12-05.
  - **Not available:** no session had GCP, Firebase or vendor-dashboard access. Which plan each account is on and whether each secret holds a real value are therefore **unverified**. Every row says what to check.
- The older `docs/SECRET_INVENTORY.md` (v1.64.0) predates Resend, Inngest, Arcjet, ClickHouse, PandaDoc and TypeSafe. This file supersedes its §6 "To-Pay" list.

---

## 1. Blocking for launch: money, sign-in, email, errors

Every launch account is either one of these or depends on them. Work top to bottom.

| # | Service | What it does for us | Wired in code | What to finish | Plan to be on |
|---|---|---|---|---|---|
| 1 | **Google Cloud / Firebase** (project `indii-music-founder`; Hosting sites `indii-music-founder` (landing) and `indii-music-studio` (app); Storage `indii-music-founder.firebasestorage.app`) | Auth, Firestore, Storage, Gen 2 Functions, Hosting, Cloud Run (render worker, Boardroom browser, rights broker), Vertex AI (Gemini, Veo, 20 fine-tuned agents), BigQuery, Cloud Tasks, Transcoder | Everywhere | (a) Confirm the billing account is on a paid card, not trial credits. Gen 2 Functions require Blaze, and deploys succeed, so Blaze is on. (b) **Set budget alerts** at 50/90/100% on the billing account, plus a Vertex-only budget. (c) Check the Vertex quota for the tuned-model region. (d) Turn on Cloud Monitoring alerts for 5xx rate on `stripeWebhook` and `approvePayoutBatch`. | Blaze (pay as you go) plus budgets |
| 2 | **reCAPTCHA Enterprise** (App Check) | Blocks scripted clients from every callable (`validateAppCheckV2`) | `VITE_FIREBASE_APP_CHECK_KEY` | (a) Add the **admin dashboard host** to the key's allowed domains (open since PR #1115). (b) Check the monthly assessment volume against the free allowance in the reCAPTCHA console; App Check refreshes tokens hourly per session. | Free allowance, then pay as you go |
| 3 | **Stripe** (Checkout, Billing, Connect Express) | Subscriptions, credit packs, marketplace, licensing, founder seats, POD, collaborator payouts (PR #1122) | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `ESCROW_WEBHOOK_SECRET` | (a) **Test-mode run first** (plan §8: still last). (b) Activate the live account: business details, bank, tax ID. (c) **Connect platform profile**: Express, US, separate charges and transfers. Set branding and the support email. (d) Add a live webhook endpoint for `stripeWebhook` with the events the handler routes, then store the live `whsec_`. (e) Swap to live keys in Secret Manager only after (a). (f) Turn on Radar rules for card testing. | No subscription; per-transaction fees |
| 4 | **Resend** (transactional email from `onboarding@indii.music` and `founder@indii.music`) | Onboarding, founder notes, marketing callables, Inngest jobs (`email/sendEmail.ts`, `lib/notify.ts`) | `RESEND_API_KEY`, optional `RESEND_FROM_EMAIL` | (a) **Verify the `indii.music` domain** in Resend with SPF, DKIM and a DMARC policy at the DNS host. (b) The free plan is reported at 100 emails/day and 3,000/month. One founder-wave send would hit that, so **move to Pro before any invite wave**. (c) Set up a bounce/complaint webhook, or at least watch the dashboard. Firebase Auth's own emails (verify, reset) do not go through Resend. | Pro |
| 5 | **Arcjet** (bot, rate and abuse shield on every callable, `mode: LIVE`) | `protectAuthenticatedApiRequest`; without a key, calls return 503 | `ARCJET_KEY` | Confirm the production key's plan covers launch traffic. Every callable makes at least one Arcjet decision per request (`docs/ARCJET_PROTECTION_MATRIX.md`: 236 guarded triggers). Check the request quota in the Arcjet dashboard. | Paid tier sized to traffic |
| 6 | **Sentry** (`@sentry/react`, replay) | Production error reporting | `VITE_SENTRY_DSN` (build), `SENTRY_AUTH_TOKEN/ORG/PROJECT` (source maps) | **ISSUE-1784:** the production build never received `VITE_SENTRY_DSN`, so `initSentry()` skipped and production reported nothing. Source maps were uploaded with no events to match. The env line is in `deploy.yml` (#1123), and the `VITE_SENTRY_DSN` GitHub secret already existed (set 2026-05-31), so production builds carry the DSN since 2026-12-06. **Check that a test error reaches the Sentry dashboard.** Settings to know: replay samples 10% of sessions and 100% of error sessions, `sendDefaultPii: true`, and capture is consent-gated. Pick a plan that fits replay volume, or lower `replaysSessionSampleRate`. | Team, or free with replay off |
| 7 | **Domain `indii.music`** and its mailboxes | Landing, app, auth domain, email senders, `support@indii.music` in DDEX headers | DNS | Confirm auto-renew and registrar lock. Confirm the `support@`, `onboarding@` and `founder@` mailboxes or aliases exist and are read. | n/a |

## 2. Feature-dependent: needed only if that feature is on at launch

A secret bound to a deployed function must exist or the deploy fails. Production deploys succeed, so each of these has *some* value; it may be a placeholder. Decide per feature: real key, or feature hidden.

| Service | Feature | Secrets / env | To finish if launching |
|---|---|---|---|
| **TypeSafe** (Jev, `api.typesafe.ai`) | Plausibility hints, judgments (`typesafeJudge`) | Secret `jev` | Confirm the plan's judgment quota; the client cools down per scope on timeouts. |
| **Inngest** | Background jobs (about nine function files), timeline polling, catalog admin sweep | `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | Check the free plan's execution quota against scheduled-job frequency. A paid plan is reported to start at $75/month. |
| **PandaDoc** | Agreement e-signing webhooks | `PANDADOC_API_KEY`, `PANDADOC_WEBHOOK_SECRET` | The in-app signing link (P2) is primary. Keep PandaDoc only if it is actually used; otherwise leave it unlaunched. |
| **Printful** | Print-on-demand merch (paid gate, ISSUE-1407) | `PRINTFUL_API_KEY` | Live store, billing card on file, return address. |
| **Shopify** | Merch webhook | `SHOPIFY_WEBHOOK_SECRET` | Only if the Shopify app is in use. |
| **ClickHouse** | Marketing analytics (`marketing/clickhouseClient.ts`) | `CLICKHOUSE_HOST/USERNAME/PASSWORD/WRITER_*` | Confirm the cloud service is not on an idling trial that stops. |
| **Apollo, Clearbit** | Founder/lead enrichment | `APOLLO_API_KEY`, `CLEARBIT_API_KEY` | Confirm both still sell API access (Clearbit is now inside HubSpot). Drop either if it is unused. |
| **Telegram** | Founder relay commands | `TELEGRAM_BOT_TOKEN` | Internal only; leave as is. |
| **Spotify, TikTok, Meta (Instagram), X/Twitter, Google OAuth, Microsoft** | Social connect, email-provider sign-in | `*_CLIENT_ID/SECRET`, `META_*`, `VITE_*` IDs | **App review is the long pole.** Each platform must approve production scopes (Meta App Review, TikTok Login Kit review, Spotify extended quota). Until then only listed test users can connect. Submit early; reviews take days to weeks. The deploy already refuses to build without the Spotify, TikTok and Meta public IDs. |
| **Google Maps, YouTube Data API** | Maps, video metadata | `GOOGLE_MAPS_API_KEY`, `VITE_GOOGLE_MAPS_API_KEY`, `VITE_YOUTUBE_API_KEY` | Restrict each key to its API and to the indii referrers (CLAUDE.md §3.2), and set quota caps. |
| **Cloud Run services** | Video render worker, Boardroom hosted browser, rights session broker, DSP engine | `RENDER_WORKER_URL/SECRET`, `VITE_BOARDROOM_BROWSER_URL` | Set min instances to 0 unless latency matters, and set a max instances cap on each. |
| **DDEX / DSP SFTP** (Spotify, Apple, Amazon, Deezer, Tidal, YouTube) | Direct distribution | `VITE_DDEX_DPID_*`, SFTP hosts, keytar | Needs signed DSP agreements and real DPIDs. `VITE_DDEX_LIVE_MODE` stays off until then. Replace the ingestion contact phone `+1-844-INDII-01` in `deploy.yml` with a real number. |
| **Dormant env stubs** (in `.env.example`, not in deploy) | DocuSign, Notarize, Pinata, Alchemy, WalletConnect, OpenSea, Unstoppable Domains, ACRCloud, HFA, Agent Zero (A0), mem0 | `VITE_*` | No production build receives these. Do not buy them for launch. Note that a `VITE_` value ships to every browser, so any real secret here must move to a callable first. |

## 3. Desktop app distribution

| Item | Current state (from `electron-builder.json` and `build.yml`) | To finish |
|---|---|---|
| **Apple Developer Program** (reported at $99/year) | `mac.identity: "-"` (ad-hoc) and `notarize: false`. macOS users get a Gatekeeper "unidentified developer" block. | Enroll the organization (D-U-N-S number for New Detroit Music LLC). Create a Developer ID Application certificate, then add `CSC_LINK`/`CSC_KEY_PASSWORD` and `APPLE_ID`/`APPLE_APP_SPECIFIC_PASSWORD`/`APPLE_TEAM_ID` secrets. Then set `identity` and `notarize: true`. |
| **Windows code signing** | `WINDOWS_CERTIFICATE` is wired into `build.yml`; whether the secret is set is unverified. | Since 2023 a new OV/EV certificate needs a hardware token or cloud signing (for example Azure Trusted Signing). A `.pfx` secret alone may no longer be obtainable. Pick a cloud-signing route. |
| **Auto-update** | `electron-updater` publishes to GitHub releases | Works once signing is real; unsigned updates fail on macOS. |

## 4. Engineering tooling, including Blacksmith

**Decision 2026-12-06 (owner):** Entire is the home for the code; the GitHub repository becomes a **private** copy, kept so cloud sessions started from the phone can still open the repo. CI stays on GitHub Actions in that private copy and moves to Blacksmith runners through PR #1128 (`CI_RUNNER` / `DEPLOY_RUNNER` repository variables; unset = GitHub-hosted). Depot or Buildkite only matter if GitHub is dropped entirely later. Order and owner steps are in ISSUE-1795. The analysis below was written while the repository was public.

**Facts measured on 2026-12-05:**
- `indii-music-founder/indii-music-founder` is a **public** repository.
- GitHub-hosted standard runners are free for public repositories, so CI costs **$0** today.
- From 2026-11-28 to 2026-12-05 there were 300 workflow runs:

| Workflow | Runs | Median wall time | Job-minutes per run |
|---|---|---|---|
| Build and Test | 62 | 12.5 min | about 52 |
| Deploy to Firebase Hosting | 38 | 12.6 min | about 44 |

- Projected use: about **19,500 job-minutes a month**.

**Blacksmith (blacksmith.sh).**
- Published terms: 3,000 free 2-vCPU minutes a month per organization; about $0.004/min for x64 2-vCPU after that (secondary sources; confirm on their pricing page).
- Blacksmith's own blog says GitHub added a $0.002/min platform fee on third-party runners. Confirm that too.
- At our volume that is roughly **$65–$100 a month**, against $0 now.
- The gain is speed (faster CPUs, faster caches, Docker layer cache). Two limits on that gain:
  - The deploy job's time is mostly `firebase deploy` and does not speed up.
  - The ~12.5-minute PR loop is the part that would.
- **Recommendation:** stay on GitHub-hosted runners for launch. Revisit Blacksmith only if:
  - the repository goes private (minutes start costing on GitHub too, and Blacksmith becomes the cheaper of the two); or
  - PR wait time becomes the bottleneck.
- A trial is a one-line change per job (`runs-on: blacksmith-2vcpu-ubuntu-2404`) after installing the Blacksmith GitHub App. Try `unit-tests` and the e2e shards first.

**Other tooling to confirm.** Each is a seat or plan decision, not code.
- **GitHub organization plan:** fine on Free while the repository is public.
- **Entire** (`entire.io`): CLAUDE.md makes it the checkpoint and remote standard. Its CLI is not installed in cloud sessions, where its git hook is skipped. Decide whether cloud sessions must have it.
- **Review bot:** Codex (`chatgpt-codex-connector`) reviews PRs.
- **Coding-agent seats:** Claude, Gemini/Antigravity, Jules.

**Decision needed (not a subscription).** The repository is public, and so is everything in it:
- `docs/` business decisions, funding dossier, legal drafts, the agent training datasets;
- a founder email address in `FoundersCheckout.tsx`.

The secret-scanning policy holds (no true secrets found), but this is a disclosure choice. If it should be private:
- GitHub Actions minutes become billable (about 19,500 a month; the org's included minutes depend on its plan);
- Blacksmith then becomes the cheaper option.

## 5. Order of work

1. **Today, no code:**
   - billing budgets (1b);
   - reCAPTCHA admin domain (2a);
   - confirm a production test error reaches Sentry (6);
   - Resend domain verification (4a);
   - Apple and Microsoft enrollment (both take days, so start now);
   - **Arcjet subscription (5):** move the production key to a paid plan sized to launch traffic. The owner asked on 2026-12-06 for this within days.
2. **Before any invite wave:**
   - Resend Pro (4b);
   - submit the social OAuth app reviews (§2).
3. **Stripe:**
   - test-mode run with genuine test users (covers PR #1122 funding);
   - then live activation and Connect profile;
   - then live webhook and keys (3a–3f).
4. **Production test-user pass** after deploy (plan §8 task 20).
5. **Per feature in §2:** real key or hidden. Record each decision in §6.
6. **Desktop signing (§3),** before offering desktop downloads.
7. **Blacksmith:** no action unless one of the §4 triggers happens.

## 6. Current State

- **2026-12-06:**
  - Owner chose Entire as home with GitHub as a private copy (see §4).
  - PR #1128: runner switch for Blacksmith (no effect until a variable is set).
  - ISSUE-1795: the founder record moves off the git repository to a public page (indii.music/founders), and the Settings download card stops linking to GitHub Releases. Repository visibility not yet changed.
  - Correction to ISSUE-1784 (from another session): the `VITE_SENTRY_DSN` secret has existed since 2026-05-31 and the production bundle carries the DSN; what remains is checking delivery from a signed-in session that accepted error tracking.
- **2026-12-05:**
  - Inventory written from repository evidence only. No dashboard was checked.
  - ISSUE-1784 (Sentry DSN missing from the production build) is opened. The `deploy.yml` env line is added on `claude/launch-accounts-readiness`, but the secret is not yet set.
  - Every account plan and secret value is **unverified** until someone with the dashboards fills in this section.
- **2026-12-06:**
  - Owner decision: set up the Arcjet subscription in the next few days. It moved from "before any invite wave" to step 1 of §5. To do: choose the plan in the Arcjet dashboard against the request quota (one decision per callable request, 236 guarded triggers), and confirm that the production `ARCJET_KEY` in Secret Manager belongs to that account.
  - Arcjet added to `compliance/vendors/vendor-inventory.md` as Tier 1 (callables return 503 without it). Its security review is pending: request Arcjet's SOC 2 report or security documentation when buying the plan.
  - Sentry (6): the `VITE_SENTRY_DSN` secret was not missing. It has existed since 2026-05-31; only the `deploy.yml` line was, and #1123 added it. The 2026-12-06 13:01 UTC production deploy log shows the build received it (masked) and ran the source-map upload. Still to check: a test error appears in the dashboard.
