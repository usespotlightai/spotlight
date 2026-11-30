import {
  DIGEST_LIMITS,
  type EarlyRead,
  type EarlyReads,
  earlyReadKeyOf,
  earlyReadOfKey,
  RUN_DIGEST_STATES,
  RunDigest,
  type RunDigestState,
  type ToolLoop,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { InvalidRunDigestError } from '@maintenance/domain/exceptions/invalid-run-digest.error';
import {
  DIGEST_PART_SHAPES,
  DIGEST_SHAPE,
} from '@maintenance/domain/value-objects/digest-shape';
import type { SetupTime } from '@maintenance/domain/value-objects/setup-time';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

const LOOP: ToolLoop = {
  tool: 'Bash',
  command: 'npm test',
  input: '{"command":"npm test"}',
  inputKey: '{"command":"npm test"}',
  occurrences: 1,
  longest: 3,
  calls: 3,
  at: NOW,
  cost: null,
};

const NO_EARLY_READS: EarlyReads = {
  reads: [],
  droppedReads: 0,
  changed: true,
  calls: 0,
  cost: null,
};

const digestOf = (
  shape: number,
  state: RunDigestState,
  loops: readonly ToolLoop[] = [],
  setup: SetupTime | null = null,
  earlyReads: EarlyReads | null = state === 'digested' &&
  shape >= DIGEST_PART_SHAPES.earlyReads
    ? NO_EARLY_READS
    : null,
): RunDigest =>
  RunDigest.of({
    runId: RunId.of('run_1'),
    attempt: 1,
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    taskId: TaskId.of('task_1'),
    recordedAt: NOW,
    state,
    shape,
    failures: [],
    droppedKinds: 0,
    loops,
    droppedLoopKinds: 0,
    setup,
    earlyReads,
    digestedAt: NOW,
  });

const stored = (shape: number, state: RunDigestState) => ({
  runId: RunId.of('run_1'),
  attempt: 1,
  state,
  shape,
  version: 3,
});

describe('the key of an early read', () => {
  it('reads back the read or search it was made from, and nothing else', () => {
    expect(
      earlyReadOfKey(
        earlyReadKeyOf({ kind: 'read', tool: 'Read', target: 'repo/a.ts' }),
      ),
    ).toEqual({ kind: 'read', target: 'repo/a.ts' });
    expect(
      earlyReadOfKey(
        earlyReadKeyOf({ kind: 'search', tool: 'Grep', target: 'createRoute' }),
      ),
    ).toEqual({ kind: 'search', tool: 'Grep', target: 'createRoute' });

    for (const key of [
      'not json',
      '{}',
      '["read"]',
      '["read","a","b"]',
      '["search","Grep"]',
      '["write","a"]',
    ]) {
      expect({ key, read: earlyReadOfKey(key) }).toEqual({ key, read: null });
    }
  });
});

describe('a run digest', () => {
  it('names the shape each part of the digest needs, none newer than the digest itself', () => {
    expect(DIGEST_PART_SHAPES).toEqual({
      failures: 5,
      setup: 6,
      loops: 7,
      earlyReads: 8,
    });
    expect(Math.max(...Object.values(DIGEST_PART_SHAPES))).toBe(DIGEST_SHAPE);
  });

  it('keeps setup times only from the shape that has them', () => {
    const setup: SetupTime = {
      setupMs: 60_000,
      wallMs: 90_000,
      steps: [{ name: 'setup', ms: 50_000 }],
    };

    expect(
      digestOf(DIGEST_PART_SHAPES.setup, 'digested', [], setup).setup,
    ).toEqual(setup);
    expect(digestOf(DIGEST_PART_SHAPES.setup - 1, 'digested').setup).toBeNull();
    expect(() =>
      digestOf(DIGEST_PART_SHAPES.setup - 1, 'digested', [], setup),
    ).toThrow(InvalidRunDigestError);
    expect(() => digestOf(DIGEST_SHAPE, 'unreadable', [], setup)).toThrow(
      InvalidRunDigestError,
    );
  });

  it('keeps loops only from the shape that has them', () => {
    expect(
      digestOf(DIGEST_PART_SHAPES.loops, 'digested', [LOOP]).loops,
    ).toEqual([LOOP]);
    expect(digestOf(DIGEST_PART_SHAPES.loops - 1, 'digested').loops).toEqual(
      [],
    );
    expect(() =>
      digestOf(DIGEST_PART_SHAPES.loops - 1, 'digested', [LOOP]),
    ).toThrow(InvalidRunDigestError);
  });

  it('keeps its early reads exactly when it read the attempt at the shape that has them', () => {
    const shape = DIGEST_PART_SHAPES.earlyReads;

    expect(digestOf(shape, 'digested').earlyReads).toEqual(NO_EARLY_READS);
    expect(() => digestOf(shape, 'digested', [], null, null)).toThrow(
      InvalidRunDigestError,
    );
    expect(() =>
      digestOf(shape - 1, 'digested', [], null, NO_EARLY_READS),
    ).toThrow(InvalidRunDigestError);

    for (const state of RUN_DIGEST_STATES.filter(
      (each) => each !== 'digested',
    )) {
      expect(() => digestOf(shape, state, [], null, NO_EARLY_READS)).toThrow(
        InvalidRunDigestError,
      );
    }
  });

  it('keeps each early read once within its limits, and drops reads only at the cap', () => {
    const readOf = (n: number): EarlyRead => ({
      kind: 'read',
      tool: 'Read',
      target: `src/file-${n}.ts`,
      calls: 1,
      firstStep: n,
    });
    const full = Array.from({ length: DIGEST_LIMITS.earlyReads }, (_, n) =>
      readOf(n),
    );
    const early = (change: Partial<EarlyReads>): RunDigest =>
      digestOf(DIGEST_SHAPE, 'digested', [], null, {
        ...NO_EARLY_READS,
        calls: 40,
        ...change,
      });

    expect(early({ reads: full, droppedReads: 3 }).earlyReads?.reads).toEqual(
      full,
    );
    expect(
      early({
        reads: [
          readOf(1),
          {
            kind: 'search',
            tool: 'Grep',
            target: 'src/file-1.ts',
            calls: 1,
            firstStep: 2,
          },
        ],
      }).earlyReads?.reads,
    ).toHaveLength(2);

    for (const broken of [
      { reads: [...full, readOf(99)] },
      { reads: [readOf(1)], droppedReads: 1 },
      { reads: [readOf(1), readOf(1)] },
      { reads: [{ ...readOf(1), calls: 0 }] },
      { reads: [{ ...readOf(1), calls: 41 }] },
      { reads: [{ ...readOf(1), target: ' ' }] },
      { reads: [{ ...readOf(1), target: 'a'.repeat(301) }] },
      { reads: [{ ...readOf(1), tool: '' }] },
      { calls: -1 },
      { calls: 1.5 },
      { droppedReads: -1 },
      { cost: { amount: -0.1, currency: 'USD' } },
      { cost: { amount: 0.1, currency: ' ' } },
    ]) {
      expect(() => early(broken)).toThrow(InvalidRunDigestError);
    }
  });

  it('supersedes a stored digest of an older shape whatever their states, never one of a newer shape, and within one shape only a digest that is not digested and differs in state', () => {
    const SHAPE = DIGEST_SHAPE;
    const cases = RUN_DIGEST_STATES.flatMap((before) =>
      RUN_DIGEST_STATES.flatMap((after) =>
        [SHAPE - 1, SHAPE, SHAPE + 1].map((storedShape) => ({
          before,
          after,
          storedShape,
          supersedes: digestOf(SHAPE, after).supersedes(
            stored(storedShape, before),
          ),
        })),
      ),
    );

    expect(
      cases
        .filter((each) => each.supersedes)
        .map((each) => [each.storedShape - SHAPE, each.before, each.after]),
    ).toEqual([
      [-1, 'digested', 'digested'],
      [-1, 'digested', 'unreadable'],
      [-1, 'digested', 'undigestible'],
      [-1, 'unreadable', 'digested'],
      [0, 'unreadable', 'digested'],
      [-1, 'unreadable', 'unreadable'],
      [-1, 'unreadable', 'undigestible'],
      [0, 'unreadable', 'undigestible'],
      [-1, 'undigestible', 'digested'],
      [0, 'undigestible', 'digested'],
      [-1, 'undigestible', 'unreadable'],
      [0, 'undigestible', 'unreadable'],
      [-1, 'undigestible', 'undigestible'],
    ]);
  });
});
