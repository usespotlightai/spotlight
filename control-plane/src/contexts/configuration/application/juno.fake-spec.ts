import type { AgentRecord } from '@agents/application/contracts/agent-record.contract';

export const JUNO: AgentRecord = {
  id: '4d2f7a91-6c3e-4b58-9e07-1a8b5c6d7e20',
  version: 3,
  teamId: 'team_core',
  key: 'juno',
  name: 'Juno',
  role: 'Fixes flaky tests',
  avatar: { shape: 'clover', color: 'teal' },
  prompt: 'Ask before you change the CI setup.\n',
  harness: 'claude-code',
  model: null,
  effort: 'high',
  repositories: ['acme/api'],
  tools: ['linear', 'linear.comment', 'sentry'],
  tasks: { lines: ['delivery'], file: 'propose', maxOpen: 3 },
  monthlyCeiling: 50,
  routines: [
    {
      key: 'morning',
      cron: '0 9 * * 1-5',
      timezone: 'Europe/Luxembourg',
      on: null,
      match: {},
      instruction: 'Report the flaky tests of yesterday.',
    },
    {
      key: 'red-main',
      cron: null,
      timezone: null,
      on: 'github.checks.failed',
      match: { branch: 'main' },
      instruction: 'Find the change that broke it.',
    },
  ],
  managedBy: 'app',
};
