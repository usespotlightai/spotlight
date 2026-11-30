import {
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

const digestOf = (
  shape: number,
  state: RunDigestState,
  loops: readonly ToolLoop[] = [],
  setup: SetupTime | null = null,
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
    digestedAt: NOW,
  });

const stored = (shape: number, state: RunDigestState) => ({
  runId: RunId.of('run_1'),
  attempt: 1,
  state,
  shape,
  version: 3,
});

describe('a run digest', () => {
  it('names the shape each part of the digest needs, none newer than the digest itself', () => {
    expect(DIGEST_PART_SHAPES).toEqual({
      failures: 5,
      setup: 6,
      loops: 7,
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
