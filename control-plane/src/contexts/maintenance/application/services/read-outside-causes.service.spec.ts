import type {
  CorrectedTask,
  ProducingRun,
} from '@maintenance/application/ports/work.port';
import { BaseMovedCauses } from '@maintenance/application/services/base-moved-causes.service';
import { ReadOutsideCauses } from '@maintenance/application/services/read-outside-causes.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import type { PushOnBase } from '@maintenance/domain/services/outside-cause';
import { patternClassification } from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-11T10:00:00.000Z');

const WORKSPACE = WorkspaceId.of('ws_1');

const LINE = LineId.of('line_1');

const STATION = StationId.of('station_review');

const TASK = TaskId.of('task_1');

const RUN = RunId.of('run_2');

const TASK_ROUTE = { kind: 'task', taskId: TaskId.of('task_fix') } as const;

const conflictOf = (id: string) =>
  Correction.noted({
    id: CorrectionId.of(id),
    workspaceId: WORKSPACE,
    teamId: TeamId.of('team_1'),
    lineId: LINE,
    stationId: STATION,
    taskId: TASK,
    runId: RUN,
    source: 'agent-review',
    key: 'agent-review:run_2',
    text: 'The branch conflicts with main again. Rebase it.',
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition: null,
    author: null,
    at: NOW,
  }).classifiedAs(
    patternClassification({
      key: 'unrebased-branch',
      summary: 'Branches are handed over behind main.',
      type: 'station',
    }),
  );

const conflict = conflictOf('corr_1');

const memberOf = (correction: Correction) => ({
  correctionId: correction.id,
  taskId: correction.taskId,
  stationId: correction.stationId,
  at: correction.at,
  by: 'agent' as const,
});

const patternOf = (lead: Correction, ...corrections: Correction[]) =>
  corrections.map(memberOf).reduce(
    (pattern, each) => pattern.joined(each, true),
    Pattern.ofCorrection({
      id: PatternId.of('pattern_1'),
      workspaceId: WORKSPACE,
      teamId: TeamId.of('team_1'),
      lineId: LINE,
      key: 'unrebased-branch',
      summary: 'Branches are handed over behind main.',
      type: 'station',
      member: memberOf(lead),
      surfaces: true,
    }),
  );

const TASK_READ: CorrectedTask = {
  id: TASK,
  workspaceId: WORKSPACE,
  teamId: TeamId.of('team_1'),
  lineId: LINE,
  title: 'Add a team filter',
  pullRequests: [
    { url: 'https://github.com/acme/api/pull/7', merged: true, closed: true },
  ],
};

const REVIEWED: ProducingRun = {
  runId: RUN,
  lineId: LINE,
  stationId: STATION,
  orderedAt: NOW,
  heads: [{ folder: 'api', started: 'aaa1111', ended: 'abc1234' }],
  changed: [],
  pullRequestWrites: [],
};

const reading = (
  over: {
    pushes?: () => Promise<readonly PushOnBase[]>;
    pattern?: Pattern;
  } = {},
) => {
  const unread = new Set([conflict.id.value]);
  const saved: Correction[] = [];
  const savedPatterns: Pattern[] = [];
  const groupings: TaskGrouping[] = [];
  const grouping = TaskGrouping.decided({
    taskId: TASK,
    workspaceId: WORKSPACE,
    teamId: TeamId.of('team_1'),
    lineId: LINE,
  }).grouped();
  const patterns = [over.pattern ?? patternOf(conflict)];

  const job = new ReadOutsideCauses(
    partial<CorrectionRepository>({
      causeUnread: async () =>
        unread.has(conflict.id.value) ? [conflict] : [],
      causeRead: async (ids) => {
        ids.forEach((each) => unread.delete(each.value));
      },
      save: async (correction) => {
        saved.push(correction);
      },
    }),
    partial<PatternRepository>({
      ofLineLocked: async () => patterns,
      save: async (pattern) => {
        savedPatterns.push(pattern);
      },
    }),
    partial<TaskGroupingRepository>({
      ofTask: async () => grouping,
      save: async (each) => {
        groupings.push(each);
      },
    }),
    { task: async () => TASK_READ },
    new BaseMovedCauses(
      { producingRuns: async () => [REVIEWED] },
      {
        of:
          over.pushes ??
          (async () => [
            { head: 'abc1234', heldBase: true, baseMovedSince: true },
          ]),
      },
    ),
    { now: () => NOW, sleep: async () => {} },
    { inTransaction: (work) => work() },
    { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  );

  return { job, unread, saved, savedPatterns, groupings };
};

describe('reading the outside cause of review feedback recorded earlier (R11-P3-13)', () => {
  it('takes a conflict on a head that held its base out of its pattern, and groups its task again with the cause known', async () => {
    const other = conflictOf('corr_2');
    const { job, unread, saved, savedPatterns, groupings } = reading({
      pattern: patternOf(conflict, other),
    });

    await job.processDue();

    expect(saved).toMatchObject([
      { outside: 'base-moved', classified: false, faultsItsRun: false },
    ]);
    expect(
      savedPatterns.flatMap((each) => each.members.map((m) => m.correctionId)),
    ).toEqual([other.id]);
    expect(groupings.map((each) => each.hasPendingJob)).toEqual([true]);
    expect(unread.size).toBe(0);
  });

  it('leaves a conflict the run pushed already behind its base as it was', async () => {
    const { job, unread, saved } = reading({
      pushes: async () => [
        { head: 'abc1234', heldBase: false, baseMovedSince: true },
      ],
    });

    await job.processDue();

    expect(saved).toEqual([]);
    expect(unread.size).toBe(0);
  });

  it('reads it again later while a pattern being filed holds it', async () => {
    const { job, unread, saved } = reading({
      pattern: patternOf(conflict)
        .joined(memberOf(conflict), true)
        .filed(TASK_ROUTE, NOW),
    });

    await job.processDue();

    expect(saved).toEqual([]);
    expect(unread.size).toBe(1);
  });

  it('reads it again later when GitHub does not answer, and gives up when GitHub refuses', async () => {
    const unanswered = reading({
      pushes: async () => {
        throw new UpstreamError('GitHub', 'busy', 502, true);
      },
    });
    const refused = reading({
      pushes: async () => {
        throw new UpstreamError('GitHub', 'not found', 404, false);
      },
    });

    await unanswered.job.processDue();
    await refused.job.processDue();

    expect(unanswered.unread.size).toBe(1);
    expect(refused.unread.size).toBe(0);
    expect(refused.saved).toEqual([]);
  });
});
