import path from 'path';

export default [
  {
    extends: './vitest.config.ts',
    test: {
      name: 'renderer',
      environment: 'jsdom',
      include: ['packages/renderer/src/**/*.{test,spec}.{ts,tsx}'],
      exclude: ['dist/**', 'e2e/**', 'node_modules/**', 'packages/renderer/src/test/security/**/*.rules.test.ts'],
    }
  },
  {
    extends: './vitest.config.ts',
    test: {
      name: 'landing',
      environment: 'jsdom',
      include: ['packages/landing/src/**/*.{test,spec}.{ts,tsx}'],
      exclude: ['dist/**', 'e2e/**', 'node_modules/**'],
    }
  },
  {
    extends: './vitest.config.ts',
    test: {
      name: 'main',
      environment: 'node',
      include: ['packages/main/src/**/*.{test,spec}.{ts,tsx}'],
      exclude: ['dist/**', 'e2e/**', 'node_modules/**'],
    }
  },
  {
    extends: './vitest.config.ts',
    test: {
      name: 'shared',
      environment: 'node',
      include: ['packages/shared/src/**/*.{test,spec}.{ts,tsx}'],
      exclude: ['dist/**', 'e2e/**', 'node_modules/**'],
    }
  },
  {
    extends: './vitest.config.ts',
    test: {
      name: 'video-compiler',
      environment: 'node',
      include: ['packages/video-compiler/src/**/*.{test,spec}.{ts,tsx}'],
      exclude: ['dist/**', 'e2e/**', 'node_modules/**'],
    }
  },
  {
    extends: './vitest.config.ts',
    test: {
      name: 'render-worker',
      environment: 'node',
      include: ['packages/render-worker/src/**/*.{test,spec}.{ts,tsx}'],
      exclude: ['dist/**', 'e2e/**', 'node_modules/**'],
    }
  },
  {
    extends: './vitest.config.ts',
    test: {
      name: 'firebase',
      environment: 'node',
      include: [
        'packages/firebase/src/**/*.{test,spec}.{ts,tsx}',
        'packages/firebase/src/observability/__tests__/GcpErrorReporter.test.backup.ts',
      ],
      exclude: ['dist/**', 'e2e/**', 'node_modules/**', 'packages/firebase/src/test/security/**'],
      setupFiles: [path.resolve(import.meta.dirname, './packages/firebase/src/test/setup.ts')],
      hookTimeout: 30000,
    }
  },
  {
    extends: './vitest.config.ts',
    test: {
      name: 'sdk',
      environment: 'node',
      include: ['packages/sdk/src/**/*.{test,spec}.{ts,tsx}'],
      exclude: ['dist/**', 'e2e/**', 'node_modules/**'],
    }
  },
  {
    extends: './vitest.config.ts',
    test: {
      name: 'rights-session-broker',
      environment: 'node',
      include: ['packages/rights-session-broker/src/**/*.{test,spec}.{ts,tsx}'],
      exclude: ['dist/**', 'e2e/**', 'node_modules/**'],
      setupFiles: [],
    }
  },
  {
    extends: './vitest.config.ts',
    test: {
      name: 'rights-browser-worker',
      environment: 'node',
      include: ['packages/rights-browser-worker/src/**/*.{test,spec}.{ts,tsx}'],
      exclude: ['dist/**', 'e2e/**', 'node_modules/**'],
      setupFiles: [],
    }
  },
  {
    extends: './vitest.config.ts',
    test: {
      name: 'admin-dashboard',
      environment: 'jsdom',
      include: [
        'packages/admin-dashboard/**/*.{test,spec}.{ts,tsx}',
        'packages/admin-dashboard/src/**/*.{test,spec}.{ts,tsx}',
      ],
      exclude: ['dist/**', 'e2e/**', 'node_modules/**'],
      // The root config's setupFiles mock Firebase client SDKs and jsdom globals
      // for the renderer; admin-dashboard uses firebase-admin (server-side) and
      // its own React tree, neither of which needs that mock surface.
      setupFiles: [],
    }
  },
  {
    extends: './vitest.config.ts',
    test: {
      name: 'mcp-server-local',
      environment: 'node',
      include: ['packages/mcp-server-local/src/**/*.{test,spec}.{ts,tsx}'],
      exclude: ['dist/**', 'e2e/**', 'node_modules/**'],
      setupFiles: [],
    }
  },
];
