import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import { runDigestOfRow } from '@maintenance/infrastructure/persistence/drizzle/mappers/run-digest.mapper';
import type {
  SetupTimeColumn,
  ToolFailureColumn,
  ToolLoopColumn,
} from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

const LOOP: ToolLoopColumn = {
  tool: 'Bash',
  command: 'npm test',
  input: '{"command":"npm test"}',
  inputKey: '{"command":"npm test"}',
  occurrences: 1,
  longest: 3,
  calls: 3,
  at: NOW.toISOString(),
  cost: { amount: 0.1, currency: 'USD' },
};

const FAILURE: ToolFailureColumn = {
  tool: 'Bash',
  command: 'npm test',
  errorKind: 'Timed out',
  errorLine: 'Timed out after 60s',
  calls: 2,
  at: NOW.toISOString(),
  output: 'Timed out',
  stepsAfter: 1,
  costAfter: { amount: 0.2, currency: 'USD' },
};

const SETUP: SetupTimeColumn = {
  setupMs: 60_000,
  wallMs: 90_000,
  steps: [{ name: 'setup', ms: 50_000 }],
};

const rowOf = (
  loops: readonly ToolLoopColumn[],
  parts: {
    readonly failures?: readonly ToolFailureColumn[];
    readonly setup?: SetupTimeColumn | null;
  } = {},
) => ({
  runId: 'run_1',
  attempt: 1,
  workspaceId: 'ws_1',
  teamId: 'team_1',
  taskId: 'task_1',
  recordedAt: NOW,
  state: 'digested' as const,
  shape: DIGEST_SHAPE,
  failures: parts.failures ?? [],
  droppedKinds: 0,
  loops,
  droppedLoopKinds: 0,
  setup: parts.setup ?? null,
  digestedAt: NOW,
  version: 2,
});

describe('a stored run digest', () => {
  it('restores each loop from its known fields only', () => {
    const stored = { ...LOOP, steps: 3, extra: 'kept out' };
    const [loop] = runDigestOfRow(rowOf([stored])).loops;

    expect(loop).toEqual({ ...LOOP, at: NOW });
  });

  it('restores each failure and the setup time from their known fields only', () => {
    const failure = { ...FAILURE, extra: 'kept out' };
    const setup = {
      ...SETUP,
      extra: 'kept out',
      steps: [{ name: 'setup', ms: 50_000, extra: 'kept out' }],
    };
    const digest = runDigestOfRow(rowOf([], { failures: [failure], setup }));

    expect(digest.failures).toEqual([{ ...FAILURE, at: NOW }]);
    expect(digest.setup).toEqual(SETUP);
  });
});
