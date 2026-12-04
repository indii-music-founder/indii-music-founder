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

## 📅 THIS WEEK (Dec 3–6, 2026): legal, Terms and fees

All of these are founder-only: they need your facts, your signature, your payment, or your decision. Nothing here can be done by an agent. Draft: `docs/legal/TERMS_OF_SERVICE_DRAFT_2026-12-03.md` (Part B = decisions). Ledger: ISSUE-1765, ISSUE-1766, ISSUE-1755.

### A. Send me (facts I cannot look up)
| # | Item | Where it lands |
|---|------|----------------|
| L1 | State where New Detroit Music LLC was formed | Terms opening paragraph |
| L2 | Registered business street address (no P.O. box) | Terms §22.7, DMCA agent filing |
| L3 | Phone number for legal notices | DMCA agent filing and page |
| L4 | DMCA agent name: a person, or a title such as "Legal Department" | Terms §11.1, DMCA page |
| L5 | Inboxes for intimate-image removals, impersonation reports, security reports (or "use legal@indii.music for all three") | Terms §3.1, §11.4, §11.5 |

### B. Do and pay (only you can)
| # | Item | Cost | How |
|---|------|------|-----|
| P1 | Register the DMCA designated agent with the U.S. Copyright Office | **$6** (fees change Jan 5, 2027; file before then) | https://dmca.copyright.gov/osp/login.html. Needs: legal name, street address, alternate names (indii, indii.music, app.indii.music, indii Studio), agent name/organization/address/phone/email, a primary contact. Expires after 3 years; each $6 amendment renews it. Send me the confirmation so the page can go live (ISSUE-1766). |
| P2 | Create the inboxes from L5 if you want dedicated ones | Free as aliases on the existing email domain | Your email admin console |
| P3 | Send the Terms draft and `docs/legal/COUNSEL_REVIEW_2026-11-30.md` to an attorney | Attorney's fee (unknown) | Candidates in `docs/legal/ATTORNEY_OUTREACH_O3.md` and `LEGAL_SERVICES_DIRECTORY.md` |

### C. Decide (draft Part B; recommended default in brackets)
| # | Decision |
|---|----------|
| D1 | Governing law and courts [Michigan, Wayne County] |
| D2 | Arbitration with 30-day opt-out, or courts only [arbitration; confirm with counsel] |
| D3 | Refunds [14 days on first payment; unused credit packs within 14 days] |
| D4 | Minimum age [13 with guardian; only adults distribute, sign, get paid, buy] or 18 |
| D5 | Backup retention, export window after termination, proof deadline for samples [30 days / 30 days / 10 business days] |
| D6 | Payout holds only on the disputed release [yes] |
| D7 | Existing users re-accept the new Terms at next sign-in [yes] |
| D8 | Should the post rewriter be told never to write "AI" in artists' own posts? A live run returned "smart AI" |

### D. Merge (in this order)
1. `claude/onboarding-redirect-race` — ISSUE-1764 fix + ledger closures
2. `claude/unified-terms-draft` — Terms draft, website samples wording, ISSUE-1765/1766 (stacked on 1)

**Nothing publishes the new Terms until A, P1 and P3 are done.** Then an agent wires one Terms source into both `/terms` pages, bumps `STUDIO_TERMS_VERSION`, and adds re-acceptance at sign-in (draft Part D).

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
