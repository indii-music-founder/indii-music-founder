 

// The code lives in ./CustomDashboardWidgets/ (split by scripts/codemods/split-module.mjs to keep
// files under the line budget). This file keeps the module's public API.
export {
    DEFAULT_WIDGETS,
    STORAGE_KEY,
    migrateWidgets,
    loadWidgets,
} from '@/modules/dashboard/components/CustomDashboardWidgets/part1';
export {
    WIDGET_RENDERERS,
    formatEstimatedRunCost,
    CostEstimatorWidget,
} from '@/modules/dashboard/components/CustomDashboardWidgets/part2';
export type { WidgetType, Widget } from '@/modules/dashboard/components/dashboardWidgetDefinitions';
export { WIDGET_DEFINITIONS } from '@/modules/dashboard/components/dashboardWidgetDefinitions';
