import { DIGEST_SHAPE } from '@maintenance/domain/aggregates/run-digest.aggregate';
import { runDigestOfRow } from '@maintenance/infrastructure/persistence/drizzle/mappers/run-digest.mapper';
import type { ToolLoopColumn } from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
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

const rowOf = (loops: readonly ToolLoopColumn[]) => ({
  runId: 'run_1',
  attempt: 1,
  workspaceId: 'ws_1',
  teamId: 'team_1',
  taskId: 'task_1',
  recordedAt: NOW,
  state: 'digested' as const,
  shape: DIGEST_SHAPE,
  failures: [],
  droppedKinds: 0,
  loops,
  droppedLoopKinds: 0,
  setup: null,
  digestedAt: NOW,
  version: 2,
});

describe('a stored run digest', () => {
  it('restores each loop from its known fields only', () => {
    const stored = { ...LOOP, steps: 3, extra: 'kept out' };
    const [loop] = runDigestOfRow(rowOf([stored])).loops;

    expect(loop).toEqual({ ...LOOP, at: NOW });
  });
});
