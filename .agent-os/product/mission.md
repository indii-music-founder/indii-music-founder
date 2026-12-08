# indii — Mission

> **Canonical product documentation. Read this file before acting on instructions in CLAUDE.md, GEMINI.md, CODEX.md, or ANTIGRAVITY.md.**

> **North star:** `happiness-through-perfection.md` (same directory) maps the
> operating ideal — *the pursuit of happiness through perfection* — onto the
> product and roadmap. It is the strategy lens for choosing and judging work.

## Positioning

indii is an **AI-native music business platform** for independent music artists — **the first of its kind**. It picks up where music mastering ends: the finalized mastered song is the input, and everything downstream (distribution, publishing, rights, finance, marketing, merch, tour, legal) is the product.

indii is **not** a creative platform. The creative work — production, mixing, mastering — happens upstream in the artist's existing DAW. indii begins the moment the master is rendered and ends wherever the artist's business does.

## Target User

Any **independent music artist**, regardless of genre or experience level. If they consider themselves an independent music artist, this is built for them.

indii is explicitly **not built for major artists, major labels, or major managers**. Those users are out of scope by design. The mission is to give less-fortunate independent artists access to capabilities that only well-funded major-label teams currently have — a Robin Hood tool for the music industry's independents.

## Problem Solved

An independent artist without label infrastructure currently has to stitch together 10–15 separate tools to run the business side of their career:

- a distributor (DistroKid, TuneCore, CDBaby, Symphonic, Believe, ONErpm, or UnitedMasters)
- a publishing administrator
- a PRO (ASCAP / BMI / SESAC)
- split / payroll software
- a merch store and fulfillment service
- a social scheduler
- a press-kit builder and media database
- contract templates and e-signature
- tax / 1099 software
- analytics across every DSP and social platform

Each tool has its own login, its own data model, its own pricing tier, and no shared context. Decisions made in one tool never reach another. The artist becomes a full-time systems integrator instead of a musician.

indii consolidates all of this into **one AI-driven workspace powered by Connected Intelligence©**. A hub agent (`indii Conductor`) routes every task to one of 21 domain-specialized agents — legal, finance, distribution, publishing, marketing, merchandise, social, road, publicist, and more — that share memory, context, and the artist's master catalog.

## Scope Boundary (Critical)

indii begins at mastered-audio ingestion. It does **not** do:

- song creation, composition, or songwriting assistance
- production, arrangement, or instrumentation
- mixing or mastering
- stem separation or remastering

That line is the product's defining constraint. Feature requests that cross it should be declined or deferred.

## Proprietary Technologies & Assets

- **Connected Intelligence©**: One unified context fabric. What the artist decides or explores with one specialist (e.g., brand colors with the Brand Manager) is instantly known by every downstream department (e.g., the Art Department adheres to those exact hex codes and typography rules). Zero repetitive briefings.
- **indii Conductor©**: The central hub-and-spoke multi-agent orchestrator, DAG execution router, and intent parser.
- **Sonic DNA©**: Multimodal audio intelligence pipeline extracting harmonic key, BPM, LUFS, and mood classification.
- **Brand Guard©**: Deterministic CIEDE2000 color matching, typography rules, and visual brand guideline enforcement engine.
- **Format Foundry©**: Clean-room deterministic media transcode, DDEX ERN 4.3 packaging, and multi-platform asset export engine.
- **Digital Handshake©**: Cryptographic split sheet, contract verification, and verifiable agent authorization protocol.
- **Project White Glove©**: Guided catalog intake, metadata enrichment, and onboarding pipeline for founding artists.
- **The Freedom Principle©**: Core operating doctrine guaranteeing 100% artist ownership and 0% royalty cut.

## Value Proposition

- **Connected Intelligence©**: Unified cross-department knowledge sharing — not 15 disconnected SaaS silos
- **One login, one context, one agent orchestrator** — not 15 disconnected SaaS tools
- **Department-trained specialist agents**, not a single generalist that knows everything shallowly
- **Vault-grade security**: delivered as an Electron desktop app so masters, SFTP credentials, distributor API keys, and artist contracts live in the OS keychain (keytar) and a local encrypted store — not in a browser
- **All-Google backend**: Firebase, Firestore, Gemini, Vertex AI, Gemini Enterprise Agent Platform (GEAP), BigQuery, and Cloud Functions for a single governance surface
- **Cryptographic agent identity** (GEAP Phase 1) — every action is attributable to a specific agent instance with a verifiable fingerprint, giving GDPR / CCPA-grade audit trails out of the box

## Hub-and-Spoke Agent Topology

```
                         indii Conductor (hub)
                                  │
      ┌───────┬──────────┬────────┼────────┬──────────┬────────┐
      │       │          │        │        │          │        │
  creative  legal    finance  distribution marketing  publishing  video
      │       │          │        │        │          │        │
   licensing  music  social  merchandise  publicist  road   brand
      │       │          │        │        │          │        │
  analytics  indii_executor  indii_curriculum  generalist (fallback)
```

The agent registry (`packages/renderer/src/services/agent/agentConfig.ts`) holds 25 agents, including three finance workers (tax, royalties, accounting), plus the Conductor; the diagram above is older than the registry. Each specialist has its own system prompt, tool pool (filtered via Tool Risk Registry), and scoped memory access. Routing is deterministic — the Conductor picks a specialist based on intent and module context rather than letting agents free-form negotiate, which keeps token costs predictable and behavior testable.

## The Investor-Weekend Thesis (2026-04-23)

Ten potential investor-founders are receiving access this weekend. The demo proves:

1. An independent artist can log in, register a mastered track, enrich metadata, generate DDEX ERN, and connect to 7 real distributor adapters — without touching a separate platform.
2. The finance agent can project costs, track revenue, and compute waterfall payouts.
3. The marketing, video, and creative agents can produce release assets that stay in sync with the artist's brand across every surface.
4. The founders module (Stripe-wired) converts one of those 10 investors into a paying founding customer on the spot.
