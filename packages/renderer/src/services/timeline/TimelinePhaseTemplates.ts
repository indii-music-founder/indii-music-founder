/**
 * TimelinePhaseTemplates.ts
 *
 * Pre-built phase templates for common multi-month campaign patterns.
 * These templates define phase structures with relative timing so they
 * scale to any duration the user chooses.
 *
 * Templates available:
 * - Single Release (8 weeks)
 * - Album Rollout (16 weeks)
 * - Merch Drop (4 weeks)
 * - Tour Promotion (12 weeks)
 * - indii 28-Day Frontloaded Growth Protocol (4 weeks)
 */

// The code lives in ./TimelinePhaseTemplates/ (split by scripts/codemods/split-module.mjs to keep
// files under the line budget). This file keeps the module's public API.
export {
    TIMELINE_TEMPLATES,
    getTimelineTemplate,
    listTimelineTemplates,
} from '@/services/timeline/TimelinePhaseTemplates/part2';
