import {
  DIGEST_LIMITS,
  type EarlyRead,
  type EarlyReads,
  earlyReadKeyOf,
  earlyReadOfKey,
  SHELL_CONTENT_SEARCHES,
  RUN_DIGEST_STATES,
  RunDigest,
  type RunDigestState,
  type ToolLoop,
  type WastedLookup,
  type WastedLookups,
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

const NO_WASTE: WastedLookups = { pairs: [], droppedPairs: 0 };

const digestOf = (
  shape: number,
  state: RunDigestState,
  loops: readonly ToolLoop[] = [],
  setup: SetupTime | null = null,
  earlyReads: EarlyReads | null = state === 'digested' &&
  shape >= DIGEST_PART_SHAPES.earlyReads
    ? NO_EARLY_READS
    : null,
  wastedLookups: WastedLookups | null = state === 'digested' &&
  shape >= DIGEST_PART_SHAPES.wastedLookups
    ? NO_WASTE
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
    wastedLookups,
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

  it('keys a search by grep, rg or git grep in the shell as the Grep tool keys it, and keeps other search tools apart', () => {
    const keyOf = (tool: string): string =>
      earlyReadKeyOf({ kind: 'search', tool, target: 'statusSchema' });

    for (const tool of SHELL_CONTENT_SEARCHES) {
      expect(keyOf(tool)).toBe(keyOf('Grep'));
    }

    expect(keyOf('Glob')).not.toBe(keyOf('Grep'));
    expect(keyOf('Bash')).not.toBe(keyOf('Grep'));
    expect(earlyReadOfKey(keyOf('rg'))).toEqual({
      kind: 'search',
      tool: 'Grep',
      target: 'statusSchema',
    });
  });
});

describe('a run digest', () => {
  it('names the shape each part of the digest needs, none newer than the digest itself', () => {
    expect(DIGEST_PART_SHAPES).toEqual({
      failures: 5,
      setup: 6,
      loops: 7,
      earlyReads: 8,
      wastedLookups: 9,
      shellLookups: 10,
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

  it('keeps its wasted lookups exactly when it read the attempt at the shape that has them', () => {
    const shape = DIGEST_PART_SHAPES.wastedLookups;

    expect(digestOf(shape, 'digested').wastedLookups).toEqual(NO_WASTE);
    expect(digestOf(shape - 1, 'digested').wastedLookups).toBeNull();
    expect(() =>
      digestOf(shape, 'digested', [], null, NO_EARLY_READS, null),
    ).toThrow(InvalidRunDigestError);
    expect(() =>
      digestOf(shape - 1, 'digested', [], null, NO_EARLY_READS, NO_WASTE),
    ).toThrow(InvalidRunDigestError);

    for (const state of RUN_DIGEST_STATES.filter(
      (each) => each !== 'digested',
    )) {
      expect(() => digestOf(shape, state, [], null, null, NO_WASTE)).toThrow(
        InvalidRunDigestError,
      );
    }
  });

  it('keeps one pair for each lookup within its limits, with the later call after the lookup, and drops pairs only at the cap', () => {
    const pairOf = (n: number): WastedLookup => ({
      lookupKind: 'search',
      lookupTool: 'Grep',
      lookupTarget: `Service${n}x`,
      lookupStep: n,
      laterTool: 'Skill',
      laterKey: '{"skill":"map"}',
      laterStep: n + 2,
      calls: 2,
      cost: { amount: 0.1, currency: 'USD' },
      example: `Service${n}x is in src/a.ts`,
    });
    const full = Array.from({ length: DIGEST_LIMITS.wastedLookups }, (_, n) =>
      pairOf(n),
    );
    const wasted = (change: Partial<WastedLookups>): RunDigest =>
      digestOf(DIGEST_SHAPE, 'digested', [], null, NO_EARLY_READS, {
        ...NO_WASTE,
        ...change,
      });

    expect(
      wasted({ pairs: full, droppedPairs: 4 }).wastedLookups?.pairs,
    ).toEqual(full);
    expect(
      wasted({
        pairs: [
          pairOf(1),
          { ...pairOf(1), lookupKind: 'read', lookupTool: 'Read' },
          { ...pairOf(2), laterKey: null, cost: null },
        ],
      }).wastedLookups?.pairs,
    ).toHaveLength(3);

    for (const broken of [
      { pairs: [...full, pairOf(99)] },
      { pairs: [pairOf(1)], droppedPairs: 1 },
      { pairs: [pairOf(1), { ...pairOf(1), laterTool: 'Read' }] },
      { pairs: [{ ...pairOf(1), laterStep: 1 }] },
      { pairs: [{ ...pairOf(1), lookupStep: -1 }] },
      { pairs: [{ ...pairOf(1), calls: 0 }] },
      { pairs: [{ ...pairOf(1), calls: 1.5 }] },
      { pairs: [{ ...pairOf(1), lookupTarget: ' ' }] },
      { pairs: [{ ...pairOf(1), lookupTarget: 'a'.repeat(301) }] },
      { pairs: [{ ...pairOf(1), laterTool: '' }] },
      { pairs: [{ ...pairOf(1), laterKey: ' ' }] },
      { pairs: [{ ...pairOf(1), laterKey: 'a'.repeat(301) }] },
      { pairs: [{ ...pairOf(1), example: '' }] },
      { pairs: [{ ...pairOf(1), example: 'a'.repeat(201) }] },
      { pairs: [{ ...pairOf(1), cost: { amount: -1, currency: 'USD' } }] },
      { droppedPairs: -1 },
    ]) {
      expect(() => wasted(broken)).toThrow(InvalidRunDigestError);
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
