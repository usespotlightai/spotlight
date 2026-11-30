import { RunDigest } from '@maintenance/domain/aggregates/run-digest.aggregate';
import { digestedRunsOf } from '@maintenance/domain/services/digested-runs';
import type {
  RecordedRun,
  RecordedRunsRead,
} from '@maintenance/domain/value-objects/digest-read';
import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-30T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);
const CAP = { most: 2, of: 'runs' } as const;

const runOf = (
  id: string,
  beganAt: Date,
  shape: number = DIGEST_SHAPE,
): RecordedRun => ({
  runId: RunId.of(id),
  taskId: TaskId.of(`task_${id}`),
  beganAt,
  agentFingerprint: null,
  attempts: [1],
  digests: [
    RunDigest.of({
      runId: RunId.of(id),
      attempt: 1,
      workspaceId: WorkspaceId.of('workspace_1'),
      teamId: TeamId.of('team_1'),
      taskId: TaskId.of(`task_${id}`),
      recordedAt: beganAt,
      state: 'digested',
      shape,
      failures: [],
      droppedKinds: 0,
      setup: null,
      earlyReads:
        shape >= 8
          ? { reads: [], droppedReads: 0, changed: true, calls: 0, cost: null }
          : null,
      loops: [],
      droppedLoopKinds: 0,
      wastedLookups: shape >= 9 ? { pairs: [], droppedPairs: 0 } : null,
      digestedAt: beganAt,
    }),
  ],
});

const cutRead: RecordedRunsRead = {
  runs: [runOf('run_new', daysAgo(1)), runOf('run_old', daysAgo(10))],
  cut: { cap: CAP, completeSince: daysAgo(10) },
};

const idsOf = (read: ReturnType<typeof digestedRunsOf>) =>
  read.kind === 'read' ? read.runs.map(({ run }) => run.runId.value) : read;

describe('the digested runs a detector reads', () => {
  it('stays read for a window the cut read covers in full, while a wider window is cut', () => {
    expect(
      idsOf(digestedRunsOf(cutRead, { since: daysAgo(14), shape: 5 })),
    ).toEqual({ kind: 'cut', cap: CAP });
    expect(
      idsOf(digestedRunsOf(cutRead, { since: daysAgo(10), shape: 5 })),
    ).toEqual(['run_new']);
    expect(
      idsOf(digestedRunsOf(cutRead, { since: daysAgo(5), shape: 5 })),
    ).toEqual(['run_new']);
  });

  it('reads any window of a read that is not cut, and keeps out a run that began at its start', () => {
    const read: RecordedRunsRead = {
      runs: [
        runOf('run_after', new Date(daysAgo(14).getTime() + 1)),
        runOf('run_at', daysAgo(14)),
      ],
      cut: null,
    };

    expect(
      idsOf(digestedRunsOf(read, { since: daysAgo(14), shape: 5 })),
    ).toEqual(['run_after']);
    expect(
      idsOf(digestedRunsOf(read, { since: daysAgo(30), shape: 5 })),
    ).toEqual(['run_after', 'run_at']);
  });

  it('reads a window as not yet digested while a run in it has no digest of the shape it needs, and ignores such a run outside it', () => {
    const read: RecordedRunsRead = {
      runs: [runOf('run_new', daysAgo(1)), runOf('run_old', daysAgo(20), 5)],
      cut: null,
    };

    expect(digestedRunsOf(read, { since: daysAgo(30), shape: 6 })).toEqual({
      kind: 'undigested',
    });
    expect(
      idsOf(digestedRunsOf(read, { since: daysAgo(14), shape: 6 })),
    ).toEqual(['run_new']);
  });
});
