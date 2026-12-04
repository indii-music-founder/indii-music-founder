import { type ModuleId } from '@/core/constants';

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * DEPARTMENT COLOR SYSTEM - Module Theme Configuration
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * This file maps modules to their official brand colors defined in index.css.
 * The CSS variables (--color-dept-*) are the Single Source of Truth.
 *
 * Color Assignments (from indii.music Brand Guide):
 * - Royalties/Finance: Gold #FFC107 - Wealth, precision
 * - Distribution: Electric Blue #2196F3 - Data flow, logistics
 * - Marketing/PR: Magenta #E91E63 - Energy, attention
 * - Legal: Slate #455A64 - Stability, serious protection
 * - Creative/A&R: Purple #9C27B0 - Magic, passion + stability
 * - Touring/Road: Deep Orange #FF5722 - Road heat, stage lights
 * - Publishing: Lime #8BC34A - Growth, catalog expansion
 * - Social: Cyan #00BCD4 - Digital presence, connectivity
 * - Licensing: Teal #009688 - Sync deals, secondary revenue
 * - Brand: Amber #FFB300 - Identity, consistency
 * - Campaign: Coral #FF7043 - Active promotions, urgency
 */

export interface ModuleColor {
    text: string;
    bg: string;
    border: string;
    ring: string;
    hoverText: string;
    hoverBg: string;
    /** CSS variable name for direct style access */
    cssVar: string;
}

/**
 * Department-to-CSS-Variable mapping for programmatic access
 * Use this when you need the raw CSS variable name
 */
export const departmentCssVars = {
    // Base Department Colors
    royalties: '--color-dept-royalties',
    finance: '--color-dept-royalties',     // Finance shares Royalties' gold
    distribution: '--color-dept-distribution',
    marketing: '--color-dept-marketing',
    legal: '--color-dept-legal',
    creative: '--color-dept-creative',
    touring: '--color-dept-touring',
    road: '--color-dept-touring',          // Road Manager = Touring
    publishing: '--color-dept-publishing',
    social: '--color-dept-social',
    licensing: '--color-dept-licensing',
    brand: '--color-dept-brand',
    campaign: '--color-dept-campaign',
    default: '--color-dept-default',

    // Module Mappings (Aliases)
    publicist: '--color-dept-marketing',   // Publicist shares Marketing
    video: '--color-dept-creative',        // Video shares Creative
    agent: '--color-dept-creative',        // Agent shares Creative
    audio: '--color-dept-distribution',             // Audio Distribution Hub shares Distribution
    onboarding: '--color-dept-creative',   // Onboarding shares Creative
    workflow: '--color-dept-social',       // Workflow shares Social
    merch: '--color-dept-brand',           // Merch shares Brand
    knowledge: '--color-dept-distribution', // Knowledge shares Distribution
    files: '--color-dept-default',
    dashboard: '--color-dept-default',
    'select-org': '--color-dept-default',
    debug: '--color-dept-default',
    investor: '--color-dept-distribution', // Investor portal shares Distribution
    settings: '--color-dept-social',       // Settings uses Social cyan
    registration: '--color-dept-licensing', // Registration uses Licensing teal
    notes: '--color-dept-licensing',                 // Notes shares Memory/Licensing teal
    'founders-recognition': '--color-dept-brand',   // Founders Recognition uses Brand amber
    memory: '--color-dept-social',                  // Memory uses Social cyan
    capture: '--color-dept-social',                 // Capture uses Social cyan
    observability: '--color-dept-distribution',     // Observability uses Distribution blue
    history: '--color-dept-default',                // History uses default
    'video-popout': '--color-dept-creative',        // Video Popout uses Creative purple
    'mobile-remote': '--color-dept-default',        // Mobile Remote uses default
    analytics: '--color-dept-distribution',         // Analytics uses Distribution blue
    desktop: '--color-dept-default',                // Desktop uses default
    security: '--color-dept-legal',                 // Security uses Legal slate
    devops: '--color-dept-distribution',            // DevOps uses Distribution blue
    screenwriter: '--color-dept-creative',          // Screenwriter uses Creative purple
    crm: '--color-dept-marketing',                  // CRM uses Marketing magenta
    'raw-converter': '--color-dept-creative',       // RAW Converter uses Creative purple
    'project-canvas': '--color-dept-creative',      // Project Canvas uses Creative purple
    'meeting-rooms': '--color-dept-creative'        // Meeting Rooms uses Creative purple
} as const;

/**
 * Get the CSS variable for a department
 * @example getDepartmentCssVar('marketing') // 'var(--color-dept-marketing)'
 */
export const getDepartmentCssVar = (dept?: string | null): string => {
    if (!dept) return `var(${departmentCssVars.default})`;
    const key = dept.toLowerCase() as keyof typeof departmentCssVars;
    return `var(${departmentCssVars[key] || departmentCssVars.default})`;
};

export const moduleColors: Record<ModuleId, ModuleColor> = {
    // ═══════════════════════════════════════════════════════════════════════════
    // MANAGER'S OFFICE - Executive roles with distinct brand colors
    // ═══════════════════════════════════════════════════════════════════════════
    brand: {
        text: 'text-dept-brand',
        bg: 'bg-dept-brand/10',
        border: 'border-dept-brand',
        ring: 'focus-within:ring-dept-brand/50',
        hoverText: 'hover:text-dept-brand',
        hoverBg: 'hover:bg-dept-brand/5',
        cssVar: '--color-dept-brand',
    },
    road: {
        // Touring/Live - Deep Orange #FF5722: Road heat, stage lights
        text: 'text-dept-touring',
        bg: 'bg-dept-touring/10',
        border: 'border-dept-touring',
        ring: 'focus-within:ring-dept-touring/50',
        hoverText: 'hover:text-dept-touring',
        hoverBg: 'hover:bg-dept-touring/5',
        cssVar: '--color-dept-touring',
    },
    campaign: {
        // Campaign - Coral #FF7043: Active promotions, urgency
        text: 'text-dept-campaign',
        bg: 'bg-dept-campaign/10',
        border: 'border-dept-campaign',
        ring: 'focus-within:ring-dept-campaign/50',
        hoverText: 'hover:text-dept-campaign',
        hoverBg: 'hover:bg-dept-campaign/5',
        cssVar: '--color-dept-campaign',
    },
    publicist: {
        // Publicist shares Marketing's energy
        text: 'text-dept-marketing',
        bg: 'bg-dept-marketing/10',
        border: 'border-dept-marketing',
        ring: 'focus-within:ring-dept-marketing/50',
        hoverText: 'hover:text-dept-marketing',
        hoverBg: 'hover:bg-dept-marketing/5',
        cssVar: '--color-dept-marketing',
    },

    // ═══════════════════════════════════════════════════════════════════════════
    // DEPARTMENTS - Core operational divisions with official brand colors
    // ═══════════════════════════════════════════════════════════════════════════
    marketing: {
        // Marketing & PR - Vibrant Magenta #E91E63: Energy, attention-grabbing
        text: 'text-dept-marketing',
        bg: 'bg-dept-marketing/10',
        border: 'border-dept-marketing',
        ring: 'focus-within:ring-dept-marketing/50',
        hoverText: 'hover:text-dept-marketing',
        hoverBg: 'hover:bg-dept-marketing/5',
        cssVar: '--color-dept-marketing',
    },
    social: {
        // Social Media - Cyan #00BCD4: Digital presence, viral connectivity
        text: 'text-dept-social',
        bg: 'bg-dept-social/10',
        border: 'border-dept-social',
        ring: 'focus-within:ring-dept-social/50',
        hoverText: 'hover:text-dept-social',
        hoverBg: 'hover:bg-dept-social/5',
        cssVar: '--color-dept-social',
    },
    legal: {
        // Legal & Contracts - Slate #455A64: Stability, "ink on paper"
        text: 'text-dept-legal',
        bg: 'bg-dept-legal/10',
        border: 'border-dept-legal',
        ring: 'focus-within:ring-dept-legal/50',
        hoverText: 'hover:text-dept-legal',
        hoverBg: 'hover:bg-dept-legal/5',
        cssVar: '--color-dept-legal',
    },
    publishing: {
        // Publishing - Lime #8BC34A: Growth, fresh output, catalog expansion
        text: 'text-dept-publishing',
        bg: 'bg-dept-publishing/10',
        border: 'border-dept-publishing',
        ring: 'focus-within:ring-dept-publishing/50',
        hoverText: 'hover:text-dept-publishing',
        hoverBg: 'hover:bg-dept-publishing/5',
        cssVar: '--color-dept-publishing',
    },
    finance: {
        // Finance & Royalties - Gold #FFC107: Wealth, precision, "Gold Standard"
        text: 'text-dept-royalties',
        bg: 'bg-dept-royalties/10',
        border: 'border-dept-royalties',
        ring: 'focus-within:ring-dept-royalties/50',
        hoverText: 'hover:text-dept-royalties',
        hoverBg: 'hover:bg-dept-royalties/5',
        cssVar: '--color-dept-royalties',
    },
    licensing: {
        // Licensing - Teal #009688: Sync deals, secondary revenue streams
        text: 'text-dept-licensing',
        bg: 'bg-dept-licensing/10',
        border: 'border-dept-licensing',
        ring: 'focus-within:ring-dept-licensing/50',
        hoverText: 'hover:text-dept-licensing',
        hoverBg: 'hover:bg-dept-licensing/5',
        cssVar: '--color-dept-licensing',
    },

    // ═══════════════════════════════════════════════════════════════════════════
    // CREATIVE TOOLS - Production-focused modules
    // ═══════════════════════════════════════════════════════════════════════════
    creative: {
        // A&R / Creative - Purple #9C27B0: Magic, passion + stability
        text: 'text-dept-creative',
        bg: 'bg-dept-creative/10',
        border: 'border-dept-creative',
        ring: 'focus-within:ring-dept-creative/50',
        hoverText: 'hover:text-dept-creative',
        hoverBg: 'hover:bg-dept-creative/5',
        cssVar: '--color-dept-creative',
    },
    workflow: {
        // Workflow uses Social's connectivity cyan
        text: 'text-dept-social',
        bg: 'bg-dept-social/10',
        border: 'border-dept-social',
        ring: 'focus-within:ring-dept-social/50',
        hoverText: 'hover:text-dept-social',
        hoverBg: 'hover:bg-dept-social/5',
        cssVar: '--color-dept-social',
    },

    // ═══════════════════════════════════════════════════════════════════════════
    // SYSTEM & UTILITY - Neutral tones for non-departmental views
    // ═══════════════════════════════════════════════════════════════════════════
    dashboard: {
        text: 'text-dept-default',
        bg: 'bg-dept-default/10',
        border: 'border-dept-default',
        ring: 'focus-within:ring-dept-default/50',
        hoverText: 'hover:text-white',
        hoverBg: 'hover:bg-dept-default/5',
        cssVar: '--color-dept-default',
    },
    'select-org': {
        text: 'text-dept-default',
        bg: 'bg-dept-default/10',
        border: 'border-dept-default',
        ring: 'focus-within:ring-dept-default/50',
        hoverText: 'hover:text-white',
        hoverBg: 'hover:bg-dept-default/5',
        cssVar: '--color-dept-default',
    },
    knowledge: {
        // Knowledge base uses Distribution's blue (data flow)
        text: 'text-dept-distribution',
        bg: 'bg-dept-distribution/10',
        border: 'border-dept-distribution',
        ring: 'focus-within:ring-dept-distribution/50',
        hoverText: 'hover:text-dept-distribution',
        hoverBg: 'hover:bg-dept-distribution/5',
        cssVar: '--color-dept-distribution',
    },
    onboarding: {
        // Onboarding uses Creative's welcoming green
        text: 'text-dept-creative',
        bg: 'bg-dept-creative/10',
        border: 'border-dept-creative',
        ring: 'focus-within:ring-dept-creative/50',
        hoverText: 'hover:text-dept-creative',
        hoverBg: 'hover:bg-dept-creative/5',
        cssVar: '--color-dept-creative',
    },
    agent: {
        // Agent — Signature Green for Autonomous intelligence
        text: 'text-dept-creative',
        bg: 'bg-dept-creative/10',
        border: 'border-dept-creative',
        ring: 'focus-within:ring-dept-creative/50',
        hoverText: 'hover:text-dept-creative',
        hoverBg: 'hover:bg-dept-creative/5',
        cssVar: '--color-dept-creative',
    },
    distribution: {
        // Distribution - Electric Blue #2196F3: Data flow, logistics, global reach
        text: 'text-dept-distribution',
        bg: 'bg-dept-distribution/10',
        border: 'border-dept-distribution',
        ring: 'focus-within:ring-dept-distribution/50',
        hoverText: 'hover:text-dept-distribution',
        hoverBg: 'hover:bg-dept-distribution/5',
        cssVar: '--color-dept-distribution',
    },
    merch: {
        // Merch uses Brand's amber (product identity)
        text: 'text-dept-brand',
        bg: 'bg-dept-brand/10',
        border: 'border-dept-brand',
        ring: 'focus-within:ring-dept-brand/50',
        hoverText: 'hover:text-dept-brand',
        hoverBg: 'hover:bg-dept-brand/5',
        cssVar: '--color-dept-brand',
    },
    files: {
        text: 'text-dept-default',
        bg: 'bg-dept-default/10',
        border: 'border-dept-default',
        ring: 'focus-within:ring-dept-default/50',
        hoverText: 'hover:text-white',
        hoverBg: 'hover:bg-dept-default/5',
        cssVar: '--color-dept-default',
    },
    observability: {
        text: 'text-dept-distribution',
        bg: 'bg-dept-distribution/10',
        border: 'border-dept-distribution',
        ring: 'focus-within:ring-dept-distribution/50',
        hoverText: 'hover:text-dept-distribution',
        hoverBg: 'hover:bg-dept-distribution/5',
        cssVar: '--color-dept-distribution',
    },
    history: {
        text: 'text-dept-default',
        bg: 'bg-dept-default/10',
        border: 'border-dept-default',
        ring: 'focus-within:ring-dept-default/50',
        hoverText: 'hover:text-white',
        hoverBg: 'hover:bg-dept-default/5',
        cssVar: '--color-dept-default',
    },
    debug: {
        text: 'text-red-500',
        bg: 'bg-red-500/10',
        border: 'border-red-500',
        ring: 'focus-within:ring-red-500/50',
        hoverText: 'hover:text-red-400',
        hoverBg: 'hover:bg-red-500/5',
        cssVar: '--color-dept-default',
    },
    investor: {
        text: 'text-dept-distribution',
        bg: 'bg-dept-distribution/10',
        border: 'border-dept-distribution',
        ring: 'focus-within:ring-dept-distribution/50',
        hoverText: 'hover:text-dept-distribution',
        hoverBg: 'hover:bg-dept-distribution/5',
        cssVar: '--color-dept-distribution',
    },
    capture: {
        text: 'text-dept-creative',
        bg: 'bg-dept-creative/10',
        border: 'border-dept-creative',
        ring: 'focus-within:ring-dept-creative/50',
        hoverText: 'hover:text-dept-creative',
        hoverBg: 'hover:bg-dept-creative/5',
        cssVar: '--color-dept-creative',
    },
    memory: {
        // Always-On Memory — Teal for knowledge/intelligence
        text: 'text-teal-400',
        bg: 'bg-teal-500/10',
        border: 'border-teal-500',
        ring: 'focus-within:ring-teal-500/50',
        hoverText: 'hover:text-teal-300',
        hoverBg: 'hover:bg-teal-500/5',
        cssVar: '--color-dept-licensing',
    },
    notes: {
        // Notes shares Memory's teal note-taking surface
        text: 'text-teal-400',
        bg: 'bg-teal-500/10',
        border: 'border-teal-500',
        ring: 'focus-within:ring-teal-500/50',
        hoverText: 'hover:text-teal-300',
        hoverBg: 'hover:bg-teal-500/5',
        cssVar: '--color-dept-licensing',
    },
    marketplace: {
        // Marketplace shares Brand's amber (product identity)
        text: 'text-dept-brand',
        bg: 'bg-dept-brand/10',
        border: 'border-dept-brand',
        ring: 'focus-within:ring-dept-brand/50',
        hoverText: 'hover:text-dept-brand',
        hoverBg: 'hover:bg-dept-brand/5',
        cssVar: '--color-dept-brand',
    },
    settings: {
        // Settings — Cyan for user configuration
        text: 'text-cyan-400',
        bg: 'bg-cyan-500/10',
        border: 'border-cyan-500',
        ring: 'focus-within:ring-cyan-500/50',
        hoverText: 'hover:text-cyan-300',
        hoverBg: 'hover:bg-cyan-500/5',
        cssVar: '--color-dept-social',
    },
    'mobile-remote': {
        // Mobile Remote — Indigo for remote control / connectivity
        text: 'text-indigo-400',
        bg: 'bg-indigo-500/10',
        border: 'border-indigo-500',
        ring: 'focus-within:ring-indigo-500/50',
        hoverText: 'hover:text-indigo-300',
        hoverBg: 'hover:bg-indigo-500/5',
        cssVar: '--color-dept-default',
    },
    analytics: {
        // Growth Intelligence — Violet for data science, prediction
        text: 'text-violet-400',
        bg: 'bg-violet-500/10',
        border: 'border-violet-500',
        ring: 'focus-within:ring-violet-500/50',
        hoverText: 'hover:text-violet-300',
        hoverBg: 'hover:bg-violet-500/5',
        cssVar: '--color-dept-default',
    },
    desktop: {
        // Desktop/System Config
        text: 'text-gray-300',
        bg: 'bg-gray-800/10',
        border: 'border-gray-700',
        ring: 'focus-within:ring-gray-600/50',
        hoverText: 'hover:text-white',
        hoverBg: 'hover:bg-gray-800/20',
        cssVar: '--color-dept-default',
    },
    'founders-checkout': {
        // Founders Pass
        text: 'text-amber-400',
        bg: 'bg-amber-500/10',
        border: 'border-amber-500/30',
        ring: 'focus-within:ring-amber-500/50',
        hoverText: 'hover:text-amber-300',
        hoverBg: 'hover:bg-amber-500/20',
        cssVar: '--color-dept-brand',
    },
    'founders-portal': {
        // Founders Portal
        text: 'text-amber-400',
        bg: 'bg-amber-500/10',
        border: 'border-amber-500/30',
        ring: 'focus-within:ring-amber-500/50',
        hoverText: 'hover:text-amber-300',
        hoverBg: 'hover:bg-amber-500/20',
        cssVar: '--color-dept-brand',
    },
    'video-popout': {
        text: 'text-gray-300',
        bg: 'bg-black',
        border: 'border-gray-800',
        ring: 'focus-within:ring-gray-600/50',
        hoverText: 'hover:text-white',
        hoverBg: 'hover:bg-gray-800/20',
        cssVar: '--color-dept-creative',
    },
    'sign': {
        // Split sheet signing page — Legal slate
        text: 'text-dept-legal',
        bg: 'bg-dept-legal/10',
        border: 'border-dept-legal',
        ring: 'focus-within:ring-dept-legal/50',
        hoverText: 'hover:text-dept-legal',
        hoverBg: 'hover:bg-dept-legal/5',
        cssVar: '--color-dept-legal',
    },
    'collaborations': {
        // Collaborator's split sheets and payouts — Legal slate
        text: 'text-dept-legal',
        bg: 'bg-dept-legal/10',
        border: 'border-dept-legal',
        ring: 'focus-within:ring-dept-legal/50',
        hoverText: 'hover:text-dept-legal',
        hoverBg: 'hover:bg-dept-legal/5',
        cssVar: '--color-dept-legal',
    },
    'registration': {
        // Registration Center — Teal for filing/compliance flows
        text: 'text-dept-licensing',
        bg: 'bg-dept-licensing/10',
        border: 'border-dept-licensing',
        ring: 'focus-within:ring-dept-licensing/50',
        hoverText: 'hover:text-dept-licensing',
        hoverBg: 'hover:bg-dept-licensing/5',
        cssVar: '--color-dept-licensing',
    },

    'security': {
        // Security — Red for alerts & compliance
        text: 'text-red-500',
        bg: 'bg-red-500/10',
        border: 'border-red-500',
        ring: 'focus-within:ring-red-500/50',
        hoverText: 'hover:text-red-400',
        hoverBg: 'hover:bg-red-500/5',
        cssVar: '--color-red-500', // match the red text (pill, tint and glow were default green)
    },
    'devops': {
        text: 'text-green-500',
        bg: 'bg-green-500/10',
        border: 'border-green-500',
        ring: 'focus-within:ring-green-500/50',
        hoverText: 'hover:text-green-400',
        hoverBg: 'hover:bg-green-500/5',
        cssVar: '--color-dept-default',
    },
    'screenwriter': {
        text: 'text-rose-400',
        bg: 'bg-rose-500/10',
        border: 'border-rose-500/20',
        ring: 'ring-rose-500/30',
        hoverText: 'group-hover:text-rose-300',
        hoverBg: 'hover:bg-rose-500/20',
        // ISSUE-1441: cssVar must be a CSS variable name — consumers wrap it in
        // var(...), so a raw HSL string produced invalid CSS.
        cssVar: '--color-dept-creative'
    },
    crm: {
        text: 'text-violet-400',
        bg: 'bg-violet-500/10',
        border: 'border-violet-500/20',
        ring: 'ring-violet-500/30',
        hoverText: 'group-hover:text-violet-300',
        hoverBg: 'hover:bg-violet-500/20',
        cssVar: '--color-dept-marketing'
    },
    'founders-recognition': {
        text: 'text-amber-400',
        bg: 'bg-amber-500/10',
        border: 'border-amber-500/20',
        ring: 'ring-amber-500/30',
        hoverText: 'group-hover:text-amber-300',
        hoverBg: 'hover:bg-amber-500/20',
        cssVar: '--color-dept-brand'
    },
    'raw-converter': {
        text: 'text-purple-400',
        bg: 'bg-purple-500/10',
        border: 'border-purple-500/20',
        ring: 'ring-purple-500/30',
        hoverText: 'group-hover:text-purple-300',
        hoverBg: 'hover:bg-purple-500/20',
        cssVar: '--color-dept-creative'
    },
    'project-canvas': {
        text: 'text-dept-creative',
        bg: 'bg-dept-creative/10',
        border: 'border-dept-creative',
        ring: 'focus-within:ring-dept-creative/50',
        hoverText: 'hover:text-dept-creative',
        hoverBg: 'hover:bg-dept-creative/5',
        cssVar: '--color-dept-creative'
    },
    'meeting-rooms': {
        text: 'text-indigo-300',
        bg: 'bg-indigo-500/10',
        border: 'border-indigo-500/30',
        ring: 'focus-within:ring-indigo-500/50',
        hoverText: 'hover:text-indigo-200',
        hoverBg: 'hover:bg-indigo-500/15',
        cssVar: '--color-dept-creative'
    }
};

export const getColorForModule = (moduleId: ModuleId): ModuleColor => {
    return moduleColors[moduleId] || moduleColors.dashboard;
};
