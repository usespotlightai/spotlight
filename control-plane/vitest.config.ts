import { resolve } from 'node:path';

import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

import {
  databaseNamed,
  E2E_DATABASE,
  E2E_SERVER,
} from './test/support/e2e-database-url';
import { EvenShards } from './test/support/even-shards';
import { E2E_LONG_POLL_MS } from './test/support/long-poll';

// Do not use the app's own database. A control plane on that database takes the work of the tests.
const E2E_ENV = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'warn',
  DATABASE_URL: databaseNamed(E2E_SERVER, E2E_DATABASE),
  GITHUB_CLIENT_ID: 'test-client-id',
  GITHUB_CLIENT_SECRET: 'test-client-secret',
  GITHUB_APP_ID: 'test-app-id',
  GITHUB_APP_PRIVATE_KEY: 'test-private-key',
  BETTER_AUTH_SECRET: 'test-better-auth-secret-not-a-real-one',
  BETTER_AUTH_URL: 'http://localhost:3000',
  SPOTLIGHT_SECRETS_KEY: 'S9+m23g9lI8X4VNFd0ayFXJH7P14Q3GZGsNvjCglc/Q=',
  SPOTLIGHT_OUTBOUND_ALLOWED_HOSTS: '127.0.0.1',
  SPOTLIGHT_OUTBOUND_ALLOW_LOOPBACK: 'true',
  S3_BUCKET: 'files',
  SPOTLIGHT_LONG_POLL_MS: String(E2E_LONG_POLL_MS),
  // Flows that do not test calibration run whatever replays score.
  SPOTLIGHT_REPLAY_CALIBRATION: 'warn',
  // Flows that do not test judge proposals keep their stub judges' claims.
  SPOTLIGHT_JUDGE_PROPOSALS: 'off',
};

// The semi-live suite reads the dev stack's database and runs the real judge and search agent; it never runs in CI.
const SEMI_LIVE_ENV = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'warn',
  GITHUB_CLIENT_ID: 'semi-live-client-id',
  GITHUB_CLIENT_SECRET: 'semi-live-client-secret',
  GITHUB_APP_ID: 'semi-live-app-id',
  GITHUB_APP_PRIVATE_KEY: 'semi-live-private-key',
  BETTER_AUTH_SECRET: 'semi-live-better-auth-secret-not-a-real-one',
  BETTER_AUTH_URL: 'http://localhost:3000',
  SPOTLIGHT_SECRETS_KEY: E2E_ENV.SPOTLIGHT_SECRETS_KEY,
  S3_BUCKET: 'files',
};

// The flag of the image, for the same fault: https://github.com/nodejs/node/issues/66366. From source every thread compiles with WebAssembly, so the tests met it first. .docker/control-plane/Dockerfile says when to remove it.
const NODE_FLAGS = ['--no-wasm-code-gc'];

const shared = {
  plugins: [swc.vite({ module: { type: 'es6' } })],
  resolve: {
    alias: {
      '@platform': resolve(__dirname, 'src/platform'),
      '@shared-kernel': resolve(__dirname, 'src/shared-kernel'),
      '@lines': resolve(__dirname, 'src/contexts/lines'),
      '@runs': resolve(__dirname, 'src/contexts/runs'),
      '@work': resolve(__dirname, 'src/contexts/work'),
      '@runners': resolve(__dirname, 'src/contexts/runners'),
      '@change-review': resolve(__dirname, 'src/contexts/change-review'),
      '@maintenance': resolve(__dirname, 'src/contexts/maintenance'),
      '@memory': resolve(__dirname, 'src/contexts/memory'),
      '@insights': resolve(__dirname, 'src/contexts/insights'),
      '@replays': resolve(__dirname, 'src/contexts/replays'),
      '@github': resolve(__dirname, 'src/contexts/github'),
      '@integrations': resolve(__dirname, 'src/contexts/integrations'),
      '@configuration': resolve(__dirname, 'src/contexts/configuration'),
      '@identity': resolve(__dirname, 'src/contexts/identity'),
      '@secrets': resolve(__dirname, 'src/contexts/secrets'),
      '@catalog': resolve(__dirname, 'src/contexts/catalog'),
      '@notifications': resolve(__dirname, 'src/contexts/notifications'),
      '@assist': resolve(__dirname, 'src/contexts/assist'),
      '@agents': resolve(__dirname, 'src/contexts/agents'),
      '@': resolve(__dirname, 'src'),
    },
  },
};

export default defineConfig({
  test: {
    fsModuleCache: true,
    sequence: { sequencer: EvenShards },
    projects: [
      {
        ...shared,
        test: {
          name: 'unit',
          environment: 'node',
          execArgv: NODE_FLAGS,
          include: [
            'src/**/*.spec.ts',
            'test/architecture/**/*.spec.ts',
            'test/seams/**/*.spec.ts',
            'test/semi-live/**/*.spec.ts',
          ],
          restoreMocks: true,
        },
      },
      {
        ...shared,
        test: {
          name: 'e2e',
          environment: 'node',
          execArgv: NODE_FLAGS,
          include: ['test/**/*.e2e-spec.{ts,mts}'],
          restoreMocks: true,
          isolate: false,
          env: E2E_ENV,
          globalSetup: ['test/support/e2e-database.ts'],
          setupFiles: ['test/support/one-query-per-client.ts'],
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
      {
        ...shared,
        test: {
          name: 'semi-live',
          environment: 'node',
          execArgv: NODE_FLAGS,
          include: ['test/semi-live/**/*.semi-live-spec.ts'],
          env: SEMI_LIVE_ENV,
          fileParallelism: false,
          testTimeout: 60 * 60_000,
          hookTimeout: 10 * 60_000,
        },
      },
    ],
  },
});
