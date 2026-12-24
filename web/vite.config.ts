import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import babel from '@rolldown/plugin-babel';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import tailwindcss from '@tailwindcss/vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

import { QUERY_RESULT_SHAPE_VERSION } from './src/lib/query-result-shape.ts';
import { apiUnavailable } from './vite/api-unavailable.ts';
import { appFiles } from './vite/app-files.ts';

const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN;

const apiShape = createHash('sha256')
  .update(
    readFileSync(
      path.resolve(import.meta.dirname, 'src/lib/api/types.gen.ts'),
      'utf8',
    ).replaceAll(/\/\*[\s\S]*?\*\//g, ''),
  )
  .digest('hex')
  .slice(0, 16);

export default defineConfig(({ command }) => ({
  define: {
    'import.meta.env.VITE_API_SHAPE': JSON.stringify(apiShape),
    'import.meta.env.VITE_RELEASE': JSON.stringify(
      process.env.SENTRY_RELEASE ?? '',
    ),
  },
  plugins: [
    react(),
    babel({
      presets: [
        reactCompilerPreset({
          panicThreshold: command === 'build' ? 'all_errors' : 'none',
        }),
      ],
    }),
    tailwindcss(),
    apiUnavailable(),
    appFiles(
      path.resolve(import.meta.dirname, 'src'),
      `${QUERY_RESULT_SHAPE_VERSION}-${apiShape}`,
    ),
    sentryVitePlugin({
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: sentryAuthToken,
      disable: sentryAuthToken === undefined || sentryAuthToken === '',
      telemetry: false,
      release: { name: process.env.SENTRY_RELEASE, inject: false },
      sourcemaps: { delete: true },
    }),
  ],
  build: {
    sourcemap:
      sentryAuthToken !== undefined && sentryAuthToken !== ''
        ? 'hidden'
        : false,
  },
  server: {
    allowedHosts: ['.dev.usespotlight.ai'],
    watch: {
      // After some time, inotify events from Docker Desktop do not reach the container.
      usePolling: true,
      interval: 300,
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.test.{ts,tsx}', 'vite/**/*.test.ts'],
          environment: 'jsdom',
          pool: 'vmThreads',
          setupFiles: ['./src/test/setup.ts'],
          css: false,
          restoreMocks: true,
        },
      },
      {
        extends: true,
        plugins: [
          storybookTest({
            configDir: path.resolve(import.meta.dirname, '.storybook'),
          }),
        ],
        test: {
          name: 'storybook',
          setupFiles: ['./src/stories/load-pages.ts'],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
}));
