import type { AgentCategory, ValidAgentId } from '@/services/agent/types';

/** What the app needs to list an agent before any of its code has loaded. */
export interface AgentCatalogEntry {
    id: ValidAgentId;
    name: string;
    description: string;
    color: string;
    category: AgentCategory;
}

/**
 * The listing fields of every config-based agent, in the order of
 * `AGENT_CONFIGS` (`@/services/agent/agentConfig`).
 *
 * The configurations themselves carry each agent's system prompt and tools,
 * about 1.3 MB of source. The registry lists agents from this catalog and
 * loads the configurations only when an agent first runs, so they stay out of
 * the scripts the app downloads at startup (ISSUE-1780).
 *
 * agentCatalog.test.ts fails when an entry here differs from its configuration:
 * change both together.
 */
export const AGENT_CATALOG: readonly AgentCatalogEntry[] = [
    { id: 'marketing', name: 'Marketing Director', description: 'Orchestrates multi-channel marketing campaigns, strategy, and content calendars.', color: 'bg-orange-500', category: 'department' },
    { id: 'legal', name: 'Legal Director', description: 'Drafts contracts, reviews compliance, and manages intellectual property.', color: 'bg-red-700', category: 'department' },
    { id: 'finance', name: 'Finance Director', description: 'Expert in music finance, royalty waterfalls, and tax compliance.', color: 'bg-emerald-500', category: 'department' },
    { id: 'producer', name: 'Production Director', description: 'Manages logistics, scheduling, and budgets.', color: 'bg-emerald-600', category: 'manager' },
    { id: 'director', name: 'Creative Director', description: 'Oversees the creative vision and direction of projects.', color: 'bg-pink-500', category: 'manager' },
    { id: 'screenwriter', name: 'Screenwriting Director', description: 'Specializes in scriptwriting, formatting, and narrative structure.', color: 'bg-indigo-500', category: 'manager' },
    { id: 'video', name: 'Video Director', description: 'Specializes in video production, editing, and VFX.', color: 'bg-blue-600', category: 'department' },
    { id: 'social', name: 'Social Media Director', description: 'Manages social media presence, trends, and community engagement.', color: 'bg-sky-400', category: 'department' },
    { id: 'publicist', name: 'Publicist Director', description: 'Manages public relations and media communications.', color: 'bg-pink-500', category: 'manager' },
    { id: 'road', name: 'Road Director', description: 'Manages logistics and tour planning.', color: 'bg-slate-500', category: 'department' },
    { id: 'hospitality', name: 'Hospitality Coordinator', description: 'Ensures exceptional artist care and venue hospitality through meticulous coordination.', color: 'bg-rose-500', category: 'department' },
    { id: 'event-planner', name: 'Event Production Director', description: 'Designs and executes end-to-end event production through planning and vendor coordination.', color: 'bg-green-500', category: 'department' },
    { id: 'publishing', name: 'Publishing Director', description: 'Manages musical rights, royalties, and catalog administration.', color: 'bg-indigo-600', category: 'department' },
    { id: 'licensing', name: 'Licensing Director', description: 'Manages sync licensing, master usage rights, and clearance pipelines.', color: 'bg-green-600', category: 'department' },
    { id: 'brand', name: 'Brand Director', description: 'Protects the integrity and consistency of the artist brand.', color: 'bg-slate-400', category: 'department' },
    { id: 'devops', name: 'DevOps Director', description: 'Manages cloud infrastructure, GKE clusters, and system reliability.', color: 'bg-orange-600', category: 'department' },
    { id: 'security', name: 'Security Director', description: 'Specialist for API security, data governance, and Intelligence safety checks.', color: 'bg-red-600', category: 'department' },
    { id: 'distribution', name: 'Distribution Director', description: 'Specializes in high-fidelity industrial distribution and DDEX supply chain management.', color: 'bg-cyan-500', category: 'department' },
    { id: 'music', name: 'Music Director', description: 'Expert in audio intelligence, metadata generation, and DSP compliance. Extracts Audio DNA and prepares tracks for distribution.', color: 'bg-blue-600', category: 'department' },
    { id: 'creative', name: 'Creative Director', description: 'Specializes in high-end visual design, brand identity, and asset generation.', color: '#00f2fe', category: 'department' },
    { id: 'analytics', name: 'Analytics Director', description: 'Analyzes audience intelligence, streaming data, and career metrics for independent artists.', color: 'bg-green-600', category: 'specialist' },
    { id: 'finance.tax', name: 'Tax Specialist', description: 'Tax and compliance specialist under the Finance department.', color: 'bg-emerald-600', category: 'specialist' },
    { id: 'finance.royalty', name: 'Royalty Specialist', description: 'Royalty tracking and calculations specialist under the Finance department.', color: 'bg-emerald-600', category: 'specialist' },
    { id: 'finance.accounting', name: 'Accounting Specialist', description: 'Bookkeeping and accounting specialist under the Finance department.', color: 'bg-emerald-600', category: 'specialist' },
    { id: 'rights', name: 'Rights & Registration Orchestrator', description: 'Manages copyright registration workflows, filing packets, portal submissions, and rights orchestration across PROs/CMOs.', color: 'bg-blue-700', category: 'department' },
];
