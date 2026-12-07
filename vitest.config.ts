import { defineConfig } from 'vitest/config';
import path from 'path';
import { availableParallelism } from 'os';
import workspace from './vitest.workspace';

/**
 * Vitest configuration — post-monorepo migration.
 *
 * Tests run from packages/renderer/src/ as the canonical source.
 * The `src/` symlink → `packages/renderer/src/` preserves backward
 * compatibility with open editors and other agents.
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './packages/renderer/src'),
      '@agents': path.resolve(import.meta.dirname, './agents'),
      '@shared': path.resolve(import.meta.dirname, './packages/shared/src'),
      // The runtime package import path must resolve to compiled package output;
      // the source alias below would otherwise turn `/dist/...` into `src/dist/...`.
      '@indii/shared/dist': path.resolve(import.meta.dirname, './packages/shared/dist'),
      '@indii/shared': path.resolve(import.meta.dirname, './packages/shared/src'),
      '@indii/video-compiler/fontAssets': path.resolve(import.meta.dirname, './packages/video-compiler/src/fontAssets.generated'),
      '@indii/video-compiler': path.resolve(import.meta.dirname, './packages/video-compiler/src'),
      'react': path.resolve(import.meta.dirname, './node_modules/react'),
      'react-dom': path.resolve(import.meta.dirname, './node_modules/react-dom'),
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    exclude: [
      'dist/**',
      '**/dist/**',
      'e2e/**',
      'node_modules/**',
      '**/node_modules/**',
      'repos/**',
      '.claude/**',
      '.agent/**',
      // Vendored agent skills ship their own upstream test suites. They are
      // installer payload, not application tests, and may assume the source
      // repository's private fixtures/tooling.
      '.agents/**',
      'landing-page/**',
      'archive/**',
      '_archive_legacy/**',
      'tests/**',
      'scripts/**',
      'packages/firebase/src/test/security/**',
      // Root-level interop fixture generator — performs real RSA-4096 WebCrypto ops.
      // Not a unit test. Belongs in e2e/ where it runs with pytest + longer timeout.
      'e2e_interop.test.ts',
    ],
    setupFiles: [path.resolve(import.meta.dirname, './packages/renderer/src/test/setup.ts')],
    clearMocks: true,
    restoreMocks: true,
    environmentOptions: {
      url: 'http://localhost/'
    },
    watch: false,
    reporters: ['default', 'github-actions'],
    testTimeout: 30000,
    teardownTimeout: 1000,
    hookTimeout: 30000,
    // pool: 'forks' (not 'threads'): each worker is a real OS process, so its
    // memory goes back to the OS when it exits (ISSUE-1046).
    //
    // Workers are reused from file to file (isolate: false) and
    // vitest.recycling-runner.ts gives each file the clean modules, mocks,
    // globals and document a fresh process would. Starting a process, a jsdom
    // window and every library for each of ~920 files was most of the suite's
    // time. `npm test -- --run` (scripts/vitest-run.mjs) re-runs any file that
    // fails that way in a fresh process (VITEST_ISOLATE=1) before failing.
    pool: 'forks',
    isolate: process.env.VITEST_ISOLATE === '1',
    ...(process.env.VITEST_ISOLATE === '1' ? {} : { runner: path.resolve(import.meta.dirname, './vitest.recycling-runner.ts') }),
    maxWorkers: Number(process.env.VITEST_MAX_WORKERS) || availableParallelism(),
    // Keep transformed source on disk between runs (node_modules/.experimental-vitest-cache),
    // so a run only re-transforms files that changed.
    experimental: { fsModuleCache: true },
    // Test discovery is now handled by workspace projects
    projects: workspace,
    // Item 282: Coverage thresholds — build fails if coverage drops below these
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'json-summary'],
      reportsDirectory: './coverage',
      include: ['packages/renderer/src/**/*.{ts,tsx}'],
      exclude: [
        'packages/renderer/src/test/**',
        'packages/renderer/src/**/*.test.{ts,tsx}',
        'packages/renderer/src/**/*.d.ts',
        'packages/renderer/src/types/**',
        'packages/renderer/src/vite-env.d.ts',
      ],
      thresholds: {
        branches: 70,
        functions: 60,
        lines: 60,
        statements: 60,
        perFile: true,
      },
    },
  },
});
