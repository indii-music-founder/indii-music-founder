import { logger } from '@/utils/logger';

let observabilityStarted = false;

/** Phase 3: observability and performance monitoring, and Core Web Vitals (Item 260). Runs once. */
export function startObservability(): void {
    if (observabilityStarted) return;
    observabilityStarted = true;
    Promise.all([
        import('@/services/observability/RealUserMonitoringService').then(({ initializeRealUserMonitoring }) => initializeRealUserMonitoring()),
        import('@/services/observability/CoreWebVitalsReporter').then(({ getCoreWebVitalsReporter }) => getCoreWebVitalsReporter()),
        import('@/services/observability/RequestTracingService').then(({ getRequestTracingService }) => getRequestTracingService()),
        import('@/services/observability/BundleAnalysisService').then(({ getBundleAnalysisService }) => getBundleAnalysisService()),
    ]).then(() => {
        logger.info('[Phase 3] Observability and performance monitoring initialized');
    }).catch(err => {
        logger.warn('[Phase 3] Failed to initialize observability services (non-blocking):', err);
    });

    import('@/lib/webVitals').then(({ initWebVitals }) => initWebVitals()).catch((err: unknown) => {
        logger.warn('[Startup] Web Vitals init failed (non-blocking):', err);
    });
}
