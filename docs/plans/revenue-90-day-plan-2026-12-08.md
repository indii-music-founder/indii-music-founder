# indii — $5,000 to $25,000 in 90 days

**Living plan.** Written 2026-12-08 from 10 research passes (6 market, 4 repository). Agent-neutral: any agent may pick up a slice. Update §11 (Current State) before ending any session that touches this work.

**Goal, as the owner set it:** about $5,000 of the owner's own money goes into the new business account. 90 days later the account must hold at least **$25,000**: the $5,000 plus $20,000 collected from customers. Every dollar spent on ads, creators or tools must also be earned back, so spending $3,000 raises the amount to collect to $23,000.

**Owner constraints (2026-12-08):**
- No audience yet. Nobody has been contacted, and the founders record holds only the owner's own seat.
- The owner will not do sales calls or cold DMs. People must find indii and buy through a self-serve checkout.
- The LLC, EIN, business bank account and live Stripe do not exist yet. **The 90 days start on deposit day, so all the time before it is free preparation.**
- The build is still being finished.

---

## 1. The honest odds

| Path | Realistic 90-day cash | Chance of reaching $20,000 |
|---|---|---|
| Ads, creators and content only, no live contact with buyers | $1,500–$6,000 median; $8,000–$12,000 in a good case | about 5–10% |
| The same, plus the owner on camera in a weekly live session (one-to-many, not sales calls) | $4,000–$12,000 | about 15–20% |
| The same, plus a list of about 2,000 engaged emails built **before** the clock starts | $8,000–$20,000+ | about 25–35% |

These are the researchers' estimates; no music-specific benchmark exists for them (§10). What drives them:

- **Only one product's numbers reach the goal: the $2,500 Founding seat.** Eight card sales net $19,418. Monthly plans can't get there: 300 subscribers at $22 would bring in about $6,600 by day 90.
- **No case was found of a $2,500 software-only seat sold to independent artists from cold ads with no conversation.** Every high-ticket precedent had a warm audience or human help.
- **Buyers are a narrow group.** In Ditto's 2026 survey of 5,039 independent artists, 74% earned under $1,000 from music in 2025 and 9% earned over $5,000. The seat fits that top 9%, managers, micro-labels, and artists who fund music from a day job.
- **Grants and pitch competitions:** nothing found that is open, eligible and pays out by day 90.

**So the plan does three things:**
1. Builds the audience **before** deposit day, at no cost.
2. Makes the purchase truly self-serve and trackable.
3. Spends only on channels with stop-spending rules.

It also asks one thing of you: show up on camera once a week. That's a group demo, not selling.

---

## 2. What people can buy

Every price here is already decided in code (`SubscriptionTier.ts`, `founders.ts`, `docs/business-decisions/03_REVENUE_AND_PRICING.md`). No new prices.

| Offer | Price | Net after card fees | Role |
|---|---|---|---|
| **Founding seat** | $2,500 one-time | $2,427 | The main path to the goal. No seat limit unless the owner sets one (`FOUNDER_SEAT_LIMIT`; owner decision 2026-12-08). |
| **Scale, annual prepay** | $660 first year (50% off the $110 × 12 list price, existing rule) | $640 | Second line, for managers and micro-labels |
| **Build, annual prepay** | $330 first year | $320 | For buyers who say no to the seat |
| Start, monthly or annual | $22/month or $132/year | — | Entry level; small dollars in the window |

**Scenarios that reach $23,000 net** (assumes $3,000 spent):

| Mix | Net |
|---|---|
| 7 seats + 10 Scale annual | $23,396 |
| 6 seats + 14 Scale annual | $23,531 |
| 5 seats + 12 Scale annual + 12 Build annual | $23,665 |

**Seat wording, after the legal fix in §4:** one-time software license. It includes onboarding: the owner runs the buyer's first release and rights clean-up with them, scheduled **after** payment. That is delivery, not selling. Researchers found that high-ticket music offers sell when human help is included.

---

## 3. Before deposit day (free; target 3–4 weeks)

The 90-day clock starts only when you deposit. If the list is thin, wait. January is release-planning season, so **deposit day in early-to-mid January** fits both the build and the calendar.

### 3a. Owner: company and payments (about $100–$150; 5–8 business days)

| Day | Step |
|---|---|
| 0 | File the Michigan LLC Articles online through the MiBusiness Registry: $50, plus $50 for 24-hour review. Without expedite it can take up to 10 business days. |
| 1 | Get the EIN online. It's free and issued immediately. Apply to an online bank (for example Mercury: no minimum, usually a decision in 0–2 business days). |
| 2–4 | Activate Stripe live:<br>• business details, bank, EIN<br>• the website must show what is sold, prices, refund policy, privacy policy and contact<br>• set up Stripe Tax (origin address)<br>• register the live webhook endpoint and store the live keys and webhook secret |
| 3–5 | **Proof purchase:** buy the $22 plan with your own card on a fresh account. Confirm the webhook and the entitlement, then refund it. This also starts Stripe's 7–14 day first-payout wait, which can't be skipped, so it is over before real sales. |
| — | Fund the account by wire or ACH, not a check: banks can hold large first-deposit checks. |
| — | Rename the selling entity everywhere: Terms (`packages/landing/src/pages/Terms.tsx:10`), Stripe, and the Terms draft. Today these name different LLCs. |

**Use Stripe directly.** Lemon Squeezy is closing: stores must leave by 2027-03-31. Paddle and Stripe Managed Payments cost more, and neither is faster.

### 3b. Owner and a lawyer: make the seat safe to sell (about $300–$600)

The research flagged these as blockers to fix before any seat is sold:

- **Investment language:** `founders.ts:52-54` says the $2,500 "acts as a credited basis for any future investment rounds". An older plan calls the fee "this investment". These are signs of an unregistered security, and could give every buyer a right to their money back. **Remove them before selling.** If supporters want to invest, raise money separately and properly.
- **"Tax-deductible software license":** stays (owner decision 2026-12-08: business software bought for business use is a deductible business expense).
- **Refunds: all sales final** (owner decision 2026-12-08). The seat checkout states it beside a required Terms checkbox, which is the evidence if a card payment is disputed. A dispute for something not delivered can still succeed, so deliver what the offer promises.
- **One offer, stated the same everywhere.** Today `founders.ts`, the landing section and the checkout screen disagree on:
  - the seat cap (decided: no limit unless the owner sets one)
  - AI usage: bring your own keys, or a first year included
  - desktop installers: promised in some places, not in others
  - refunds (decided: all sales final)
  - what "lifetime" means
- **Desktop installers** are unsigned (Apple enrollment needs the LLC and a D-U-N-S number). Leave them out of the offer until they ship signed. Sell the seat as web-first.
- **Sales tax:** Michigan doesn't tax browser-only SaaS. It does tax downloaded software at 6%, and the seat promises installers. Ask the lawyer or an accountant.

### 3c. Agent: make checkout self-serve and trackable (about 4–6 agent days)

Ordered. Each item gets a ledger entry in `.agent/test_ledger/OPEN_ISSUES_V4.md` when work starts. ISSUE-1372 and ISSUE-1424 already cover parts of 1, 2, 4 and 9.

| # | Slice | Why | Size |
|---|---|---|---|
| 1 | Fix `automatic_tax` on an existing customer with no address (`createCheckoutSession.ts:87-139`, `foundingOwnerCheckout.ts:165`) | Likely to fail on **every** live checkout. It has never been run against Stripe. | S |
| 2 | A card-paid founder gets the full record (seat number, receipt hash, badge, public entry) | A $2,500 buyer today sees a regular account, and manual activation then refuses them (`foundingOwnerCheckout.ts:194-337`) | M |
| 3 | Founder terms rewrite across `founders.ts`, `FounderAccessSection.tsx` and `FoundersCheckout.tsx`, per §3b | Legal, and the three screens must agree | S, after the owner and lawyer decide |
| 4 | Remove the manual invitation step from the seat purchase, so anyone signed in can buy | Done 2026-12-08 (ISSUE-1851), on the owner's decision | S |
| 5 | Public buy buttons: the landing pricing goes to sign-up and then checkout, not "checkout is closed" (`PricingSection.tsx:43-104`). Annual prepay as the default choice in the app (`useSubscription.ts:94-112`; the server already supports it) | There is no public page where a visitor can pay | M |
| 6 | Tracking: save the `utm_*` and `ref` parameters from the landing page through sign-up into checkout metadata; promotion codes on subscriptions; an affiliate tool (PromoteKit or Rewardful, about $50/month). Rewardful's Checkout method conflicts with our `client_reference_id`, so pick the integration that avoids that. | Without it we can't tell which creator or ad produced a sale, and the stop rules in §5 can't work | M |
| 7 | Refund policy page plus acceptance at checkout. Refunds and disputes remove access (`webhookHandler/part2.ts:239-372`). | Lowers dispute and reserve risk | S |
| 8 | Waitlist with referral ranks, plus a 5-email welcome series (Resend, live key and verified domain) | Turns free-tool users into a list that can be emailed on launch day | M |
| 9 | One real purchase end to end per checkout type, on the live account, then a refund | `.agent/REAL_USER_AUTHENTICITY.md`. No marketing spend until each has passed. | S |

### 3d. Build the audience before day 1 ($0)

1. **Short videos, every day.** Screen recordings of indii doing the paperwork: split sheet signed in 2 minutes, release package checked, royalty statement read. Bank 60–90 before launch, and keep posting during it. Use Instagram, TikTok and YouTube Shorts. The decided campaign is "Now what?" (`docs/business-decisions/07`). The 8 clips in the repo are 8-second silent renders; they need narration.
2. **Free tools as the way in.** The free Artist Passport and the royalty calculator are already on the landing page. Every video points to one of them. Each requires an email to see results, then joins the waitlist.
3. **Mastering engineers, studios and producers** see artists right after mastering, which is exactly where indii starts. Offer 20–30% referral commission plus a free account. Write to them once with a kit: a 60-second demo and a tracked link. That isn't selling to artists.
4. **Free community posts, answers only:** weekly promo threads on music-maker subreddits, Gearspace New Product Alert, KVR. Check each place's rules first; researchers couldn't verify them.

**Ready to deposit when:**
- every slice in §3c has passed its proof purchase
- the seat terms are fixed
- at least **1,000 emails** are on the list (stretch: 2,000)
- 60 or more videos are banked

---

## 4. The 90 days

The week-by-week schedule runs from deposit day ("D").

### Days 1–30: launch to the list, test paid channels small

- **D1:** email the list: indii is open. The first founding seats come with onboarding. Annual prepay is the main checkout. No fake deadlines or invented scarcity (`docs/business-decisions/07` rules them out); if the owner sets a seat limit, say the real number.
- **Weekly live session, about 45 minutes ("Your 2027 release plan, done live").** You run a real release through indii on screen, answer questions, and point to the seat and annual plans at the end. **It never depends on your own channel's followers.** People arrive three ways:
  1. **Guest spots (first month):** you are the guest on a small music-business creator's live stream, podcast or video, and their audience watches. This is what the creator budget below pays for.
  2. **A sign-up page filled by ads:** the session link is a Zoom or unlisted-stream sign-up page, not a channel. Meta ads aimed at musicians and producers send people to it. At $2–$8 per sign-up (research figure), $300 brings about 40–150 sign-ups. If about a third attend (agent's estimate, not measured), that is roughly 15–50 people live; everyone gets the replay.
  3. **Studio and mastering referrals:** engineers send their finishing clients the sign-up link for 20–30% of any sale.

  Your own short videos are extra reach, not the plan: new accounts usually get a few hundred views per video.
- **Creators:** three micro YouTube or short-form creators (10k–100k followers) who teach music business or music production. Each gets:
  - $300–$400 flat
  - 30% of first-year subscription revenue
  - $500 for each seat their link sells
  - a free account and a creator kit (talking points, demo account, tracked link)
- **Ads, $500 to start:** Meta, aimed at:
  - email sign-ups through the royalty calculator and Passport
  - sign-ups for the live session
  - boosting the best creator post and your best video

  No cold TikTok or YouTube ads.

### Days 31–60: add spend to what works

- Put the reserved creator money into a repeat deal with the one creator who sold, if any. Add one or two podcast or newsletter slots.
- Add up to $700 more on the best-performing ad set, plus $300 retargeting site visitors and people who attended a live session.
- Second email push: the session replay and the seats left.

### Days 61–90: close out

- Last call to the list for seats and annual plans. Stripe's payout delay means **money collected after about day 80 may not reach the bank by day 90.** Make the final push in days 65–80.
- **Stop all spending by day 75.**

---

## 5. Budget ($5,000)

| Item | Amount | Notes |
|---|---|---|
| LLC, expedite, EIN, bank | $100–$150 | Before deposit day; can come from the deposit |
| Lawyer review of the seat terms and refund policy | $300–$600 | Before the first seat is sold |
| Tools (Resend, affiliate tracking, live-session tool) for 3 months | about $300 | |
| Creators | $1,200 + $500 held for a repeat | §4 |
| Ads | $1,500 maximum | §4; stop rules below |
| **Never spent** | **the rest, at least $750** | Covers refunds and disputes. Card disputes stay open 120 days, up to 540 for something not delivered. If the lawyer costs the full $600, ads drop to $1,250. |

**Stop rules for ads** (from the ads research):
- After $40 on an ad: click rate under 0.8% or cost per click over $2 → stop that ad.
- At $300: cost per email over $8 → stop the ad set.
- At $750: fewer than 100 emails, or no paying customer → cut to retargeting only.
- At $1,500: under $450 collected and no seat sold → stop paid ads entirely.

**Creators:** a creator whose tracked link has produced no sign-ups 14 days after posting gets no further money.

---

## 6. Checkpoints

| Day | On track | If not |
|---|---|---|
| 0 | Proof purchases passed, terms fixed, 1,000+ emails | Don't deposit yet; keep building the list |
| 30 | $5,000+ collected, or 2+ seats | Paid ads down to retargeting; all spend goes to the best creator and the live session |
| 60 | $12,000+ collected | Shift the offer to annual prepay; put the seat cohort and remaining seats in every email |
| 75 | $18,000+ collected | Stop spending; final email push |

---

## 7. What would make me change this plan

- **The live session converts** (2+ seats from one session): run it twice a week and move ad money to session sign-ups.
- **A creator sells a seat:** book them again right away, and look for others like them.
- **No seat by day 45, but annual plans sell:** the goal becomes 30+ Scale or Build annual plans; for example 20 Scale + 30 Build ≈ $22,400.
- **Nothing sells by day 30 despite traffic:** the offer or the product is the problem, not the channel. Stop spending and talk to 10 people who signed up but didn't buy.

---

## 8. Skipped, and why

| Channel | Why not |
|---|---|
| AppSumo and other lifetime-deal marketplaces | They pay 60 days after month end, keep 30–70%, allow 60-day refunds, and lock the listing for 120 days. Lifetime AI compute is an open-ended cost. |
| Cold paid ads aimed straight at monthly plans | Cost per paying customer of $60–$330, against $40–$60 collected per customer in the window |
| Product Hunt, Hacker News | Wrong audience (a free half-day listing is fine) |
| NAMM travel (Jan 26–30); SXSW (Mar 15–21) | NAMM: $1,200–$2,000 in travel. SXSW: after the window. |
| Search and AI-answer visibility, build-in-public from zero | Too slow for 90 days; keep them as long-term side work |
| Grants, crowdfunding | Nothing found that pays out within the window. A crowdfunding raise must stay separate from product sales. |
| Credit packs, merch, marketplace | Too small: $15,000 would take 215 of the $70 credit pack |

---

## 9. Owner decisions (each with the agent's recommendation)

1. **Weekly live session.**
   - **What:** one fixed slot a week (for example Thursday, 7 pm Eastern), 45 minutes, on YouTube Live or Zoom, sharing your screen. Artists sign up with an email, get a reminder, and get the replay.
   - **Running order:**
     - 5 min: who you are, why indii
     - 25 min: one real song, yours or a volunteer's, taken from finished master to ready to release in indii (split sheet signed, metadata, registrations prepared, release package checked, artwork, campaign plan)
     - 10 min: chat questions
     - 5 min: the link to the seat and the annual plans
   - **Not part of it:** one-on-one calls or follow-ups.
   - **Lighter version:** record the 25-minute demo once and put it on the seat page. Lower odds.
   - **Recommended:** record it now, then go live weekly from launch.
2. **When the 90 days start.**
   - **A:** count from launch day, the first email to the list, once a real test purchase has passed, the terms are fixed and about 1,000 emails are on the list.
   - **B:** a fixed date (for example 2027-01-12).
   - **Recommended:** A, aiming for mid-January. Deposit whenever the bank opens.
3. **Seat terms.**
   - a. Seat cap: **decided 2026-12-08: as many seats as the owner wants.** `FOUNDER_SEAT_LIMIT` sets a limit if ever wanted; unset means none.
   - b. Remove the investment wording (`founders.ts:52-54`)? **Still open; recommended yes, with a lawyer.** "Tax-deductible" stays (decided 2026-12-08).
   - c. Refunds: **decided 2026-12-08: all sales final**, shown and agreed at checkout.
   - d. AI costs? **Recommended:** first year included up to the Scale plan's limits, then at cost.
   - e. Desktop app? **Recommended:** "web app now; desktop app when the signed version ships."
4. **Invitation gate.** **Decided 2026-12-08: removed.** Any verified account can buy.
5. **Which company sells.** The live Terms name New Detroit Music LLC. The planned new company is The Walking Agency LLC (chosen 2026-12-03, not yet formed; see `.agent/FOUNDER_BLOCKERS.md` C1). Stripe, the bank, the Terms and Apple signing must all use the same name. **Recommended:** sell under the new LLC from day one, unless New Detroit Music LLC is in good standing with an EIN and can open a bank account sooner.
6. **Onboarding time.** OK to give each seat buyer their first release and rights clean-up with you, scheduled after payment? Estimated 3–6 hours each, so 24–48 hours for 8 buyers. **Recommended:** yes, capped at 4 hours per buyer.
7. **Creator deal.** $300–$400 flat, 30% of first-year subscription revenue, and $500 per seat sold through their link. **Recommended:** yes.

---

## 10. Evidence and limits

- The research raw output is in the session transcripts, not in the repo. Key sources:
  - Ditto 2026 artist survey (n=5,039)
  - Stripe first-payout and reserve FAQs
  - Michigan LARA filing forms (Rev. 07/25)
  - AppSumo partner terms
  - Meta learning-phase guidance
  - a verified-revenue dataset of 3,787 indie products: median $145 MRR, 6.1% reach $10k MRR
- **Not verified:**
  - Page fetches were blocked for most vendor sites, so prices come from search summaries, often vendor marketing.
  - No benchmark specific to music software exists for ad cost, sponsorship conversion or referral share; those ranges are general-market figures or estimates.
  - The current production Stripe, Resend and Arcjet key state could not be checked from this container. The last direct read (2026-08-19) found placeholders.
  - Four repository passes (funnel, readiness, economics, self-serve) hit a usage limit. Their questions were partly answered by the others and by direct reading. **Unchecked:** cost per heavy user against plan prices (`operationCostShared.ts:126,144-149` suggests provider-cost ceilings several times the plan prices), and what a free account can do in its first 10 minutes.

---

## 11. Current State

- **2026-12-08 (slice 1, ISSUE-1848):** both card checkouts now collect and save the buyer's address (`customer_update.address = auto`), which Stripe Tax requires. Commit `fdab088`. Evidence: 115 subscription tests pass; a mutation check (fix removed) fails 3 of them; typecheck clean across 12 projects; lint clean. Not run against Stripe yet: that needs live keys and the Stripe Tax origin address. Next: slice 2 (a card-paid founder gets the full record) and slice 4 (invitation gate, waiting on the owner's yes).
- **2026-12-08 (slice 6, ISSUE-1849, server half):** both checkouts attach the buyer's saved `utm_*` tags to the Stripe payment; a founder seat sale records them for the creator's commission. Creator links must go to the landing site (`indii.music/?utm_source=<creator>&utm_medium=youtube&utm_campaign=wave1`); Studio sign-ups don't save tags yet. 123 tests, mutation checks, typecheck, lint pass.
- **2026-12-08 (slice 5, in-app half, ISSUE-1850):** Finance → Subscription now sells Start, Build and Scale yearly (default, half off the first year, renewal stated) or monthly. Landing-page buy buttons stay closed until Stripe is live. Needs the yearly coupons and prices in live Stripe.
- **2026-12-08 (slices 2, 4, 7-part, ISSUE-1851), on the owner's decisions:** no invitation needed to buy a seat; no seat limit unless `FOUNDER_SEAT_LIMIT` is set (checked before payment); a card buyer gets seat number, receipt hash, public entry and founder status on payment, the same as manual activation; the seat checkout says all sales are final beside a required Terms checkbox. Remaining from slice 7: refunds and disputes do not yet remove access.
- **2026-12-08:** plan written. Nothing in the product has changed yet. Waiting on the owner decisions in §9; after that, §3c slice 1 (the tax fix) can start without waiting for anything else.
