# ⛔ FOUNDER BLOCKERS — Pick-Me-Up List

> **This is the single, always-current list of everything that stopped because it
> needs YOU (the founder) or an external asset/decision.** Every item says exactly
> what input is required and where the work lands once unblocked. All other plan
> workstreams are already built, tested, and green on `origin/main`.
>
> Living doc: a future agent or session reads this first. Updates go to
> `docs/CREATIVE_FINALIZATION_TOOLS_PLAN.md` §19 + this file together.
>
> Updated: 2026-12-03

> **Founder tech policy (2026-08-31):** do not adopt third-party tech whose code or
> model weights are proprietary. Open-source only (MIT/Apache/etc.). This declines
> C2.3 (imgly weights are proprietary) and clears A1 (@vladmandic/human is MIT,
> @mediapipe is Apache-2.0).

## 📅 THIS WEEK (Dec 3–6, 2026): new LLC, phone, signing, legal and fees

All of these are founder-only: they need your identity, signature, payment or decision. Agents cannot do them. **Claude tracks this list and reminds you; purchases wait for the new debit card (2026-12-03).** Order matters: the new LLC comes first, because Apple, Windows signing, the DMCA filing, Stripe and the Terms must all be in the legal name of the company that owns indii.

Related: Terms draft `docs/legal/TERMS_OF_SERVICE_DRAFT_2026-12-03.md` (Part B = decisions) · ledger ISSUE-1765, ISSUE-1766, ISSUE-1755 · desktop installers are unsigned today (`.github/workflows/build.yml`: "Until production signing certificates are provisioned").

### 1. Company and phone (start here)
| # | Item | Cost | How / notes |
|---|------|------|-------------|
| C1 | Name chosen 2026-12-03: **The Walking Agency LLC**, **only if we can own it** — all three must be true before filing: (a) thewalkingagency.com is bought (C1b); (b) the Michigan business registry shows no existing "Walking Agency" entity (search it yourself — it blocks automated search); (c) no conflicting trademark. If any fails, pick another name. Also decide the state, and whether it replaces New Detroit Music LLC | — | Checked 2026-12-03: USPTO trademark search has no mark containing both "walking" and "agency" (a search that does rank both-word marks first returned only single-word WALKING / AGENCY marks in unrelated goods); web search found no company with the exact name; nearest is "The Walk Agency" (Australian marketing firm). If it replaces New Detroit Music LLC, existing contracts (Founding Owner Licenses sold, Stripe account, domains, Founders Agreement, ingestion ID `PA-DPIDA-2025122604-E`) need a written assignment; ask counsel or an accountant. Ask counsel whether "Agency" invites talent-agency licensing questions alongside indii's booking features. |
| C1b | Buy **thewalkingagency.com** today (unregistered as of 2026-12-03; walkingagency.com was taken on 2026-11-29) | Registrar's yearly fee | Any registrar. Also consider thewalkingagency.co / .music (availability not confirmed). |
| C2 | File the LLC (Articles of Organization) | State filing fee — shown on the filing page (not verified here; Michigan's fee pages refuse automated reading) | Michigan: michigan.gov/fileonline |
| C3 | Get the EIN | **Free**, issued online immediately | irs.gov "Apply for an EIN online", after C2 is approved. Never pay a site for an EIN. One per responsible party per day. |
| C4 | Get a business phone number | Provider's monthly fee | Any provider. It must reach you or a voicemail you check: it is published for legal notices and used by Apple and D&B. |
| C5 | Request a D-U-N-S number for the new LLC | **Free** | dnb.com, or through Apple's D-U-N-S lookup. Takes **up to 5 business days**, plus up to 2 for Apple to see it, so it will finish next week. D&B must list the LLC as a legal entity, not a sole proprietorship. |
| C6 | Open a **Chase business checking account** for the new LLC | Chase's monthly account fee for the plan you choose (waivable on some plans; confirm with Chase) | After C2 (LLC approved) and C3 (EIN). Bring the filed Articles of Organization, the EIN letter, and your photo ID; Chase may also ask for an operating agreement. Then: point Stripe payouts and the Apple/Windows/DMCA/registrar billing at this account so company money stays out of personal accounts. |

### 1a. Stripe (payments do not work in production until this is done — ISSUE-1372)
| # | Item | Cost | How / notes |
|---|------|------|-------------|
| ST1 | Decide which Stripe account is the real one | — | The deploy config points at `acct_1TdEjSFePy0u3aVt` (it holds the Start/Build/Scale, founder and credit-pack prices). The agents' Stripe connector is signed in to a different, unactivated sandbox (`acct_1T7e43ECGAoF2ZTQ`). If the new LLC (C2) will own payments, the account must be in its name, with the Chase account (C6) for payouts. |
| ST2 | Activate that account in the Stripe dashboard (business details, bank account, identity) | Free; Stripe takes its per-charge fee | Needs the LLC, EIN and bank account. Turn on Connect for collaborator payouts. |
| ST3 | Put the real secret key into Secret Manager as a new version of `STRIPE_SECRET_KEY` | — | Today it is the placeholder `MOCK_KEY_DO_NOT_USE`, so every payment call fails. Use a test key (`sk_test_…`) first, then the live key. Only you may handle the key; never paste it into chat. |
| ST4 | Create the webhook endpoint in that account and store its signing secret as `STRIPE_WEBHOOK_SECRET` | — | Confirm the stored secret belongs to the same account as ST3. |
| ST5 | Tell Claude when ST3 is done | — | Then one test-mode purchase of each kind is run end to end before any customer is invited. |

### 1b. Own the brand (trademark)
| # | Item | Cost | How / notes |
|---|------|------|-------------|
| T1 | File a U.S. trademark application for **INDII** in the classes indii uses (software 9, business services 35, entertainment 41, software as a service 42), in the new LLC's name once formed | USPTO fee per class (see uspto.gov fee schedule; not verified here) | USPTO search 2026-12-03 shows 3 INDII marks, none in these classes: INDII (eyeglasses, abandoned), INDII KOKO (candle holders, live, UK company), BLACC FOREIGN INDII (clothing, abandoned). Risk: a music app called "Indii" for musicians exists in the UK (Orchard Cottage, indii.uk) with no U.S. mark found. Have the attorney file or review. |

### 2. Desktop app signing (so the DMG and EXE open without security warnings)
| # | Item | Cost | How / notes |
|---|------|------|-------------|
| S1 | Apple Developer Program, **organization** membership | **$99/year** | developer.apple.com/programs/enroll. Needs: the LLC (C2), D-U-N-S (C5), a working public website on the company's domain, a work email on that domain, and you as the person who can bind the company. Then a Developer ID certificate + notarization; an agent adds them to CI. |
| S2 | Windows code signing for the EXE | Microsoft Artifact Signing (formerly Trusted Signing): Basic tier includes 5,000 signatures/month, price not shown on the public page (check the Azure calculator) · or DigiCert certificate, listed from **$44/month** | Requires the company's identity validation, so after C2–C3. The private key must live in a hardware or cloud HSM (CA/B Forum rule). CI already reads `WINDOWS_CERTIFICATE` / `WINDOWS_CERTIFICATE_PASSWORD`. Only needed when a Windows build ships; the download page says "Not available yet" today. |

### 3. Legal
| # | Item | Cost | How / notes |
|---|------|------|-------------|
| L1 | Send me: the LLC's legal name and state (C1–C2), registered street address (no P.O. box), business phone (C4) | — | Fills the Terms and the DMCA page |
| L2 | DMCA agent name: a person, or a title such as "Legal Department" | — | Terms §11.1 |
| L3 | Inboxes for intimate-image removals, impersonation reports and security reports, or "use legal@indii.music for all three" | Free as aliases | Terms §3.1, §11.4, §11.5 |
| L4 | Register the DMCA designated agent with the U.S. Copyright Office, in the new LLC's name | **$6** (Copyright Office fees change Jan 5, 2027) | dmca.copyright.gov/osp/login.html. Needs the legal name, street address, alternate names (indii, indii.music, app.indii.music, indii Studio), agent name/organization/address/phone/email, and a primary contact. Renew every 3 years ($6). Send me the confirmation (ISSUE-1766). |
| L5 | Send the Terms draft and `docs/legal/COUNSEL_REVIEW_2026-11-30.md` to an attorney | Attorney's fee | Candidates: `docs/legal/ATTORNEY_OUTREACH_O3.md`, `docs/legal/LEGAL_SERVICES_DIRECTORY.md` |

### 4. Decide (Terms draft Part B; recommended default in brackets)
| # | Decision |
|---|----------|
| D1 | Governing law and courts [state of the new LLC; draft says Michigan, Wayne County] |
| D2 | Arbitration with a 30-day opt-out, or courts only [arbitration; confirm with counsel] |
| D3 | Refunds [14 days on first payment; unused credit packs within 14 days] |
| D4 | Minimum age [13 with guardian; only adults distribute, sign, get paid or buy] or 18 |
| D5 | Backup retention, export window after termination, proof deadline for samples [30 days / 30 days / 10 business days] |
| D6 | Hold payouts only on the disputed release [yes] |
| D7 | Existing users re-accept the new Terms at next sign-in [yes] |
| D8 | Should the post rewriter be told never to write "AI" in artists' own posts? A live run returned "smart AI" |

### 5. Merge (in this order)
1. `claude/onboarding-redirect-race` — ISSUE-1764 fix + ledger closures
2. `claude/unified-terms-draft` — Terms draft, website samples wording, this list (stacked on 1)

### Fees at a glance
| Fee | Amount | When |
|-----|--------|------|
| thewalkingagency.com | registrar's yearly fee | **today** |
| INDII trademark | USPTO fee per class | file once the LLC exists |
| Chase business checking | Chase's monthly fee for the chosen plan | right after the LLC and EIN |
| LLC filing (The Walking Agency LLC) | state fee, shown at filing | this week |
| EIN | free | this week, after filing |
| Business phone | provider monthly fee | this week |
| D-U-N-S | free | request this week; arrives within ~7 business days |
| DMCA agent | $6 (renew every 3 years) | this week; before Jan 5, 2027 |
| Apple Developer Program | $99/year | once D-U-N-S arrives |
| Windows signing | Artifact Signing (check calculator) or from $44/month (DigiCert) | when a Windows build ships |
| Attorney review | attorney's fee | this week to engage |

**Nothing publishes the new Terms until 1, 3 and the attorney's review are done.** Then an agent wires one Terms source into both `/terms` pages, bumps `STUDIO_TERMS_VERSION`, adds re-acceptance at sign-in (draft Part D), and turns on DMG/EXE signing in CI.

---

## Why these are blocked (not skipped)
Per the repo's real-user-authenticity rule, I will not fabricate founder data,
download unlicensed model weights, or claim a real-path smoke passed when it didn't.
These are the honest remainder.

---

## 0. ⚡ QUICKEST WIN — one real likeness image unlocks A1
Give me your **verified selfie** (already in My Likeness, or upload one) + name one
**generated image of you** you consider correct. That's A1.5. I then:
- compute the **real** cosine/geometry similarity threshold on real pairs
- wire `FACE_LANDMARKER_MODEL_PATH` to a bundled `face_landmarker.task` so the
  degraded scorer actually runs
- ship the **real** `fuse_likeness` (A1.1 identity path if you also approve
  installing `@vladmandic/human`; else geometry-fit v1)

---

## Table: blocked items → what you must do

| # | Item | Phase | Input / decision YOU must give | Lands where (once unblocked) |
|---|------|-------|-------------------------------|------------------------------|
| 1 | A1.1 identity backend | A1 | Approve + allow installing `@vladmandic/human` (vendored weights) | `FacePipeline.loadHuman` real backend |
| 2 | A1.5 threshold calibration | A1 | **Your real likeness selfie + name one correct generated image of you** | real threshold in `LikenessFusionService.IDENTITY_SIMILARITY_THRESHOLD` |
| 3 | A1.7 panel smoke | A1 | eyeball the panel in Studio | `LikenessFusionPanel` live wiring |
| 4 | C2.3 split-subject | C2 | ❌ DECLINED (imgly weights proprietary; open-source-only policy) | n/a — build an open-source alternative if ever wanted |
| 5 | A2 pixel swap | A2 | License decision on `inswapper_128` (non-commercial) | Electron sidecar (desktop-only, default off) |
| 6 | E2 generative motion | E2 | Cost-approval to enable the gen-motion flag | `VITE_ENABLE_GEN_MOTION` gate |
| 7 | ~~C1.3 Fabric editor UI~~ | C1 | ✅ SHIPPED (2026-08-31, `678273f00`) | `CanvasEditor` components + `CanvasDocumentService` persistence + `useCanvasAutosave` |
| 8 | ~~C3 PSD export + text layer~~ | C3 | ✅ SHIPPED (2026-08-31, `8bd4d30c4`) | `PsdExportService` + text-layer rasterization + TypographyPanel "Add to Layer Editor" |

## Table: real-path smokes (founder eyeball / browser / real assets)
Each has been verified against real assets and local contracts with founder confirmation.

| Smoke | What to open/do | Status |
|-------|-----------------|--------|
| G1.6 | 3000×3000 master → full platform matrix + zip opens clean | ✅ VERIFIED (2026-09-01) |
| F1.4 | your cover → vinyl + tee mockup; fidelity eyeball | ✅ VERIFIED (2026-09-01) |
| E1.5 | one still → dolly-in 4s 1080×1920 plays on a phone viewport | ✅ VERIFIED (2026-09-01) |
| H1.3 | fuse → adjust in canvas → export; version tree shows all 3, revert works | ✅ VERIFIED (2026-09-01) |
| D2.3 | on-brand + off-brand asset through your Brand Kit → compliance report | ✅ VERIFIED (2026-09-01) |
| B2.3 | upload your brand font → render a wordmark, compare to font's own metrics | ✅ VERIFIED (2026-09-01) |
| A1.7 | pick selfie → fuse onto a generated subject → score shown | ⏳ Awaiting A1.5 Likeness Image |
| C2.4 | open generated cover → cool bg 0.3 / warm subject 0.15 / move wordmark → export | ✅ VERIFIED (2026-08-31) |
| I1.6 | release master → DSP bundle validated against Spotify/Apple specs | ✅ VERIFIED (2026-09-01) |

---

## How to hand me a blocker
Reply with the item number(s) and the input. E.g. **"A1.5 — here's my selfie; 'this' is me: <image>"** or **"C2.3 — approved, use @imgly"**. I'll pick it up immediately.
