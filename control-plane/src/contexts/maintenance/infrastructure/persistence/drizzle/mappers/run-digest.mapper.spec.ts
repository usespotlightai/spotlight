import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import {
  rowOfRunDigest,
  runDigestOfRow,
} from '@maintenance/infrastructure/persistence/drizzle/mappers/run-digest.mapper';
import type {
  EarlyReadsColumn,
  SetupTimeColumn,
  ToolFailureColumn,
  ToolLoopColumn,
  WastedLookupsColumn,
} from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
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
    readonly earlyReads?: EarlyReadsColumn | null;
    readonly wastedLookups?: WastedLookupsColumn | null;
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
  earlyReads: parts.earlyReads ?? {
    reads: [],
    droppedReads: 0,
    changed: true,
    calls: 0,
    cost: null,
  },
  wastedLookups: parts.wastedLookups ?? { pairs: [], droppedPairs: 0 },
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

  it('restores the early reads from their known fields only, and refuses a shape it cannot read', () => {
    const early = {
      reads: [
        {
          kind: 'read' as const,
          tool: 'Read',
          target: 'repo/a.ts',
          calls: 2,
          firstStep: 4,
        },
      ],
      droppedReads: 0,
      changed: true,
      calls: 5,
      cost: { amount: 0.4, currency: 'USD' },
    };
    const read = { ...early.reads[0], extra: 'kept out' };
    const digest = runDigestOfRow(
      rowOf([], { earlyReads: { ...early, reads: [read] } }),
    );

    expect(digest.earlyReads).toEqual(early);
    expect(rowOfRunDigest(digest).earlyReads).toEqual(early);
    expect(() =>
      runDigestOfRow(
        rowOf([], { earlyReads: { ...early, calls: Number.NaN } }),
      ),
    ).toThrow(InconsistentStateError);
  });

  it('restores the wasted lookups from their known fields only, and refuses a shape it cannot read', () => {
    const pair = {
      lookupKind: 'search' as const,
      lookupTool: 'Grep',
      lookupTarget: 'UserService',
      lookupStep: 2,
      laterTool: 'Skill',
      laterKey: null,
      laterStep: 9,
      calls: 7,
      cost: { amount: 0.3, currency: 'USD' },
      example: 'UserService is in src/user.ts',
    };
    const wasted = { pairs: [pair], droppedPairs: 0 };
    const extra = { ...pair, extra: 'kept out' };
    const digest = runDigestOfRow(
      rowOf([], { wastedLookups: { ...wasted, pairs: [extra] } }),
    );

    expect(digest.wastedLookups).toEqual(wasted);
    expect(rowOfRunDigest(digest).wastedLookups).toEqual(wasted);
    expect(() =>
      runDigestOfRow(
        rowOf([], { wastedLookups: { ...wasted, droppedPairs: Number.NaN } }),
      ),
    ).toThrow(InconsistentStateError);
    expect(() =>
      runDigestOfRow(
        rowOf([], {
          wastedLookups: {
            ...wasted,
            pairs: [Object.assign({}, pair, { lookupKind: 'list' })],
          },
        }),
      ),
    ).toThrow(InconsistentStateError);
  });
});
