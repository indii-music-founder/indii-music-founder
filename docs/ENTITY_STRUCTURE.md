# Entity Structure & Legal Ownership

**Purpose:** Clarify the corporate relationship between New Detroit Music LLC and indii for acquisition diligence.

---

## Planned change (2026-12-03)

The owner has chosen **The Walking Agency LLC** as the name of a new LLC for indii, on the condition that the name can be owned (domain bought, no Michigan entity with the name, no conflicting trademark). It is **not formed yet**; until it is, New Detroit Music LLC remains the legal owner described below. Open: the state of formation, and whether the new LLC replaces New Detroit Music LLC (which would require written assignment of the code, Firebase project, Stripe account, domains, ingestion ID and existing contracts). Tracked in `.agent/FOUNDER_BLOCKERS.md` (C1–C5). This also resolves the old "indii LLC" naming, which was never a registered entity.

---

## Controlling Entity

**Legal Name:** New Detroit Music LLC  
**Status:** Active  
**Role:** Owns all intellectual property, code, and assets of the indii platform

---

## Asset Ownership

| Asset | Owner | Registration | Status |
|-------|-------|--------------|--------|
| Proprietary Ingestion ID | New Detroit Music LLC | `PA-DPIDA-2025122604-E` | ✅ Active, verified |
| indii Codebase | New Detroit Music LLC | GitHub: `the-walking-agency-det/indii-Alpha-Electron` | ✅ Verified |
| Firebase Project | New Detroit Music LLC | GCP Project: `148015878263` (indii-music-founder) | ✅ Verified |
| Stripe Connect Account | New Detroit Music LLC | — | ⚠️ <TBD by William> |
| Domain Names | New Detroit Music LLC | — | ⚠️ <TBD by William> |

---

## Naming Convention in Codebase

The codebase includes references to both "indii LLC" and "New Detroit Music LLC":

- **`CLAUDE.md`:** Lists `Org: indii LLC` (marketing/product naming)
- **`package.json`:** May list `indii LLC` in author field
- **Proprietary Ingestion IP Config (`src/core/config/ingestion.ts`):** Correctly references Party ID registered to `New Detroit Music LLC`

**Clarification:** "indii" is the **product name** and operates as a DBA (Doing Business As) under the parent company **New Detroit Music LLC**. "New Detroit Music LLC" is the **legal entity** that owns and develops indii.

---

## For Acquirer Diligence

An acquirer will:

1. Verify New Detroit Music LLC has clean title to the Proprietary Ingestion ID (DPID) via Proprietary Ingestion IP Inc. lookup
2. Confirm all subsidiary assets (code, Firebase project, domains) are owned by New Detroit Music LLC
3. Review any existing contracts or IP assignments that transfer ownership

**Recommendation:** Update codebase references to consistently refer to "New Detroit Music LLC" as the owner, with "indii" as the product/brand name. This removes ambiguity during legal review.

---

**Last Updated:** 2026-04-26  
**Owner:** William Roberts (New Detroit Music LLC)  
**Audience:** Acquisition diligence teams
