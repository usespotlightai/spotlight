import { NoRepositoryAccessError } from '@maintenance/application/errors/no-repository-access.error';
import type { CorrectedAt } from '@maintenance/application/ports/pushes-on-base.port';
import type {
  CorrectedTask,
  ProducingRun,
} from '@maintenance/application/ports/work.port';
import { BaseMovedCauses } from '@maintenance/application/services/base-moved-causes.service';
import { ReadOutsideCauses } from '@maintenance/application/services/read-outside-causes.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { RepositoryRefusals } from '@maintenance/domain/aggregates/repository-refusals.aggregate';
import { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import { CorrectionVersionConflictError } from '@maintenance/domain/exceptions/correction-version-conflict.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { RepositoryRefusalsRepository } from '@maintenance/domain/repositories/repository-refusals.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import type {
  OutsideCause,
  PushOnBase,
} from '@maintenance/domain/services/outside-cause';
import { patternClassification } from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import {
  entriesApart,
  FakeOutage,
} from '@shared-kernel/application/services/entries-apart.fake-spec';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-11T10:00:00.000Z');

const WORKSPACE = WorkspaceId.of('ws_1');

const LINE = LineId.of('line_1');

const STATION = StationId.of('station_review');

const TASK = TaskId.of('task_1');

const RUN = RunId.of('run_2');

const TASK_ROUTE = { kind: 'task', taskId: TaskId.of('task_fix') } as const;

const conflictOf = (id: string, taskId = TASK, workspaceId = WORKSPACE) =>
  Correction.noted({
    id: CorrectionId.of(id),
    workspaceId,
    teamId: TeamId.of('team_1'),
    lineId: LINE,
    stationId: STATION,
    taskId,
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

const OTHER_WORKSPACE = WorkspaceId.of('ws_2');

const OTHER_TASK = TaskId.of('task_of_ws_2');

const ofOther = (id: string) => conflictOf(id, OTHER_TASK, OTHER_WORKSPACE);

const memberOf = (correction: Correction) => ({
  correctionId: correction.id,
  taskId: correction.taskId,
  stationId: correction.stationId,
  at: correction.at,
  by: 'agent' as const,
  revert: false,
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
  finishedAt: null,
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

const MOVED: readonly PushOnBase[] = [
  {
    head: 'abc1234',
    baseMoved: true,
  },
];

// Three corrections on two tasks surface it, so it can be filed.
const surfacedWith = (correction: Correction) =>
  patternOf(
    correction,
    conflictOf('corr_2', TaskId.of('task_2')),
    conflictOf('corr_3'),
  );

const reading = (
  over: {
    pushes?: (
      workspace: string,
    ) => Promise<readonly PushOnBase[] | 'unknown' | 'refused' | 'gone'>;
    patterns?: readonly Pattern[];
    due?: readonly Correction[];
    stopAnswered?: 'infrastructure' | 'work' | null;
    patternsUnreadable?: boolean;
    linePatterns?: () => Promise<readonly Pattern[]>;
    conflicts?: number;
    unreadable?: string;
    // How long another reading holds the team's refusals.
    lockedMs?: number;
  } = {},
) => {
  const unread = new Map<string, OutsideCause | null>(
    (over.due ?? [conflict]).map((each) => [each.id.value, null]),
  );
  const due = over.due ?? [conflict];
  const saved: Correction[] = [];
  const savedPatterns: Pattern[] = [];
  const groupings: TaskGrouping[] = [];
  const asked = {
    count: 0,
    at: [] as CorrectedAt[],
    of: [] as string[],
  };
  const putOff = new Map<string, Date>();
  const unknownReads = new Map<string, number>();
  const unknown = new Set<string>();
  const notices: string[] = [];
  const stuckNotices: string[] = [];
  const refusedTimes: Date[] = [];
  let now = NOW;
  let refusals = RepositoryRefusals.none({
    teamId: TeamId.of('team_1'),
    workspaceId: WORKSPACE,
  });
  let conflicts = over.conflicts ?? 0;
  const grouping = TaskGrouping.decided({
    taskId: TASK,
    workspaceId: WORKSPACE,
    teamId: TeamId.of('team_1'),
    lineId: LINE,
  }).grouped();
  const patterns = over.patterns ?? [patternOf(conflict)];

  const { apart, reported } = entriesApart(() => now);
  const job = new ReadOutsideCauses(
    partial<CorrectionRepository>({
      causeUnread: async (limit, after, at, resting) =>
        due
          .filter((each) => unread.has(each.id.value))
          .filter((each) => !unknown.has(each.id.value))
          .filter(
            (each) =>
              (putOff.get(each.id.value)?.getTime() ?? 0) <= at.getTime(),
          )
          .filter((each) => !resting.corrections.includes(each.id.value))
          .filter(
            (each) =>
              !resting.workspaces.includes(each.workspaceId.value) ||
              each.source === 'message' ||
              Boolean(unread.get(each.id.value)),
          )
          .filter((each) => !after || each.id.value > after.id.value)
          .slice(0, limit)
          .map((correction) => ({
            correction,
            found: unread.get(correction.id.value) ?? null,
            unknownReads: unknownReads.get(correction.id.value) ?? 0,
          })),
      find: async (ids) => {
        if (ids.some((id) => id.value === over.unreadable)) {
          throw new Error('the row cannot be read');
        }
        return due.filter((each) => ids.some((id) => id.equals(each.id)));
      },
      causeFound: async (id, cause) => {
        unread.set(id.value, cause);
      },
      causeUnreadUntil: async (id, found, at) => {
        if (unread.get(id.value) === found) {
          putOff.set(id.value, at);
        }
      },
      causeUnknownUntil: async (id, readsBefore, at) => {
        if ((unknownReads.get(id.value) ?? 0) === readsBefore) {
          putOff.set(id.value, at);
          unknownReads.set(id.value, readsBefore + 1);
        }
      },
      causeUnknown: async (id, readsBefore) => {
        if ((unknownReads.get(id.value) ?? 0) === readsBefore) {
          unknownReads.set(id.value, readsBefore + 1);
          unknown.add(id.value);
        }
      },
      causeNotFound: async (id) => {
        if (unread.get(id.value) === null) {
          unread.delete(id.value);
        }
      },
      causeRead: async (ids) => {
        ids.forEach((each) => unread.delete(each.value));
      },
      save: async (correction) => {
        if (conflicts > 0) {
          conflicts -= 1;
          throw new CorrectionVersionConflictError();
        }
        saved.push(correction);
      },
    }),
    partial<PatternRepository>({
      ofLineLocked: async () => {
        if (over.patternsUnreadable) {
          throw new InconsistentStateError(
            'pattern',
            'is about process, and its detector finds patterns about codebase',
          );
        }
        return over.linePatterns
          ? [...(await over.linePatterns())]
          : [...patterns];
      },
      save: async (pattern) => {
        savedPatterns.push(pattern);
      },
    }),
    partial<TaskGroupingRepository>({
      ofTaskLocked: async () => grouping,
      save: async (each) => {
        groupings.push(each);
      },
    }),
    {
      task: async (id) => ({
        ...TASK_READ,
        workspaceId: id.equals(OTHER_TASK) ? OTHER_WORKSPACE : WORKSPACE,
      }),
      stopAnswered: async () => over.stopAnswered ?? null,
    },
    new BaseMovedCauses(
      { producingRuns: async () => [REVIEWED], branchOf: async () => null },
      {
        of: async (workspace, _pullRequests, _heads, at) => {
          asked.count += 1;
          asked.of.push(workspace.value);
          asked.at.push(at);
          const said = await (over.pushes ?? (async () => MOVED))(
            workspace.value,
          );
          const repository = Repository.of('acme/api');

          return [
            typeof said === 'string'
              ? { kind: said, repository }
              : { kind: 'read', repository, pushes: said },
          ];
        },
        onBranch: async () => {
          throw new Error('A task with a pull request is read on it');
        },
      },
    ),
    partial<RepositoryRefusalsRepository>({
      forTeamLocked: async () => {
        now = new Date(now.getTime() + (over.lockedMs ?? 0));
        return refusals;
      },
      save: async (each) => {
        refusals = each;
      },
    }),
    {
      causesUnreadable: async ({ teamId, refusedAt }) => {
        notices.push(`unreadable:${teamId.value}`);
        refusedTimes.push(refusedAt);
      },
      causesReadable: async (teamId, at) => {
        notices.push(`readable:${teamId.value}:${at?.toISOString() ?? 'null'}`);
      },
      causesStuck: async ({ teamId }) => {
        stuckNotices.push(`stuck:${teamId.value}`);
      },
      causesUnstuck: async (teamId) => {
        stuckNotices.push(`unstuck:${teamId.value}`);
      },
    },
    { now: () => now, sleep: async () => {} },
    { inTransaction: (work) => work() },
    { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    apart,
  );
  const later = (ms: number) => {
    now = new Date(now.getTime() + ms);
  };

  return {
    job,
    unread,
    saved,
    savedPatterns,
    groupings,
    refusedTimes,
    asked,
    later,
    now: () => now,
    putOff,
    unknown,
    unknownReads,
    notices,
    stuckNotices,
    reported,
  };
};

describe('reading the outside cause of review feedback recorded earlier (R11-P3-13)', () => {
  it('takes a conflict the base’s later work caused out of its pattern, and groups its task again with the cause known', async () => {
    const other = conflictOf('corr_2');
    const { job, unread, saved, savedPatterns, groupings, asked } = reading({
      patterns: [patternOf(conflict, other)],
    });

    await job.processDue();

    // Its event has Insights and the station's calibrations read the send-back again (R11-P3-34).
    expect(
      saved.flatMap((each) => each.pullEvents()).map((each) => each.kind),
    ).toContain('correction.caused-outside');

    // Read as a length of time after the reviewed run started, so Spotlight's clock need not agree with GitHub's.
    expect(asked.at).toEqual([
      { afterRunStartMs: conflict.at.getTime() - REVIEWED.orderedAt.getTime() },
    ]);

    expect(saved).toMatchObject([
      { outside: 'base-moved', classified: false, faultsItsRun: false },
    ]);
    expect(
      savedPatterns.flatMap((each) =>
        each.members.map((member) => member.correctionId),
      ),
    ).toEqual([other.id]);
    expect(groupings.map((each) => each.hasPendingJob)).toEqual([true]);
    expect(unread.size).toBe(0);
  });

  it('leaves a send-back as it was when the base’s work after its head was pushed touched none of its files', async () => {
    const elsewhere = reading({
      pushes: async () => [{ ...MOVED[0], baseMoved: false }],
    });

    await elsewhere.job.processDue();

    expect(elsewhere.saved).toEqual([]);
    expect(elsewhere.unread.size).toBe(0);
  });

  it('keeps it in a dismissed pattern’s history, and still groups it again', async () => {
    const dismissed = surfacedWith(conflict).dismissed(
      UserId.of('user_1'),
      NOW,
    );
    const { job, saved, savedPatterns } = reading({ patterns: [dismissed] });

    await job.processDue();

    expect(savedPatterns).toEqual([]);
    expect(saved).toMatchObject([{ outside: 'base-moved', classified: false }]);
  });

  it('tries it again while a pattern being filed holds it, without asking GitHub twice', async () => {
    const { job, unread, saved, asked, later } = reading({
      patterns: [surfacedWith(conflict).filed(TASK_ROUTE, NOW)],
    });

    await job.processDue();
    later(11 * 60_000);
    await job.processDue();

    expect(saved).toEqual([]);
    expect(unread.get(conflict.id.value)).toBe('base-moved');
    expect(asked.count).toBe(1);
  });

  it('holds it while its pattern’s search has a config change open, so the pattern and its canary are not withdrawn under it', async () => {
    const searched = patternOf(conflict).filed({ kind: 'search' }, NOW);
    const { job, unread, saved, savedPatterns } = reading({
      patterns: [searched],
    });

    expect(searched.awaitsConfigChange).toBe(true);
    expect(searched.keepsMembers).toBe(false);

    await job.processDue();

    expect(saved).toEqual([]);
    expect(savedPatterns).toEqual([]);
    expect(unread.get(conflict.id.value)).toBe('base-moved');
  });

  it('reads the rest of the queue past a send-back whose stored patterns cannot be read, and tries that one again later', async () => {
    const other = conflictOf('corr_2', TaskId.of('task_2'));
    let broken = true;
    const { job, unread, saved, putOff, stuckNotices, later } = reading({
      due: [conflict, other],
      linePatterns: async () => {
        if (broken) {
          broken = false;
          throw new InconsistentStateError(
            'pattern',
            'is about process, and its detector finds patterns about codebase',
          );
        }
        return [];
      },
    });

    await job.processDue();

    expect(saved.map((each) => each.id)).toEqual([other.id]);
    expect(unread.get(conflict.id.value)).toBe('base-moved');
    expect(putOff.get(conflict.id.value)).toEqual(
      new Date(NOW.getTime() + 10 * 60_000),
    );
    expect(stuckNotices).toEqual(['stuck:team_1']);

    later(11 * 60_000);
    await job.processDue();

    expect(saved.map((each) => each.id)).toEqual([other.id, conflict.id]);
    expect(unread.size).toBe(0);
    expect(stuckNotices).toEqual(['stuck:team_1', 'unstuck:team_1']);
  });

  it('resolves the notice on the first pass that reads the team’s send-backs with none stuck, even after a restart', async () => {
    const { job, stuckNotices } = reading({ patterns: [] });

    await job.processDue();

    expect(stuckNotices).toEqual(['unstuck:team_1']);
  });

  it('keeps the notice while another send-back of the team is still stuck', async () => {
    const other = conflictOf('corr_2', TaskId.of('task_2'));
    let readable = 0;
    const { job, stuckNotices, later } = reading({
      due: [conflict, other],
      linePatterns: async () => {
        readable += 1;
        if (readable !== 3) {
          throw new InconsistentStateError('pattern', 'cannot be read');
        }
        return [];
      },
    });

    // Both are stuck; then the first is read, and the other still is not.
    await job.processDue();
    later(10 * 60_000);
    await job.processDue();

    expect(stuckNotices).toEqual([
      'stuck:team_1',
      'stuck:team_1',
      'stuck:team_1',
    ]);
  });

  it('reads on past a send-back that fails, reports it, and tries it again a minute later', async () => {
    let broken = true;
    const { job, saved, later, reported } = reading({
      due: [conflict, ofOther('corr_2')],
      linePatterns: async () => {
        if (broken) {
          broken = false;
          throw new Error('no such pattern');
        }
        return [];
      },
    });

    await job.processDue();
    await job.processDue();

    expect(saved.map((each) => each.id.value)).toEqual(['corr_2']);
    expect(reported).toMatchObject([
      { about: { source: 'Outside cause reading', workspaceId: 'ws_1' } },
    ]);

    later(60_000);
    await job.processDue();

    expect(saved.map((each) => each.id.value)).toEqual(['corr_2', 'corr_1']);
  });

  it('reads on past a send-back that cannot be read itself, and reports it', async () => {
    const { job, saved, reported } = reading({
      due: [conflictOf('corr_1'), conflictOf('corr_2')],
      patterns: [],
      unreadable: 'corr_1',
    });

    await job.processDue();
    await job.processDue();

    expect(saved.map((each) => each.id.value)).toEqual(['corr_2']);
    expect(reported).toHaveLength(1);
  });

  it('stops at an outage, and reads the same send-back again after it', async () => {
    let down = true;
    const { job, saved } = reading({
      due: [conflict, ofOther('corr_2')],
      linePatterns: async () => {
        if (down) {
          throw new FakeOutage('connection reset');
        }
        return [];
      },
    });

    await expect(job.processDue()).rejects.toThrow('connection reset');
    down = false;
    await job.processDue();

    expect(saved.map((each) => each.id.value)).toEqual(['corr_1', 'corr_2']);
  });

  it('reads at most a page a pass', async () => {
    const due = Array.from({ length: 25 }, (_, at) =>
      conflictOf(`corr_${String(at).padStart(2, '0')}`),
    );
    const { job, unread } = reading({
      due,
      pushes: async () => [{ ...MOVED[0], baseMoved: false }],
    });

    await job.processDue();

    expect(unread.size).toBe(5);

    await job.processDue();

    expect(unread.size).toBe(0);
  });

  it('reads a send-back another writer saved first again on the next pass, without resting the queue', async () => {
    const { job, unread, saved, asked } = reading({ conflicts: 1 });

    await job.processDue();

    expect(saved).toEqual([]);
    expect(unread.get(conflict.id.value)).toBe('base-moved');

    await job.processDue();

    expect(saved).toMatchObject([{ outside: 'base-moved' }]);
    expect(unread.size).toBe(0);
    expect(asked.count).toBe(1);
  });

  it('ends the pass at a correction GitHub does not answer for, reads the next ones, and tries that one again later', async () => {
    let busy = true;
    const { job, unread, asked, later, reported } = reading({
      due: [conflict, ofOther('corr_2')],
      pushes: async (workspace) => {
        if (busy && workspace === 'ws_1') {
          throw new UpstreamError('GitHub', 'busy', 502, true);
        }
        return MOVED;
      },
    });

    await job.processDue();
    expect(asked.of).toEqual(['ws_1']);
    await job.processDue();
    await job.processDue();
    expect(asked.of).toEqual(['ws_1', 'ws_2']);
    expect([...unread.keys()]).toEqual(['corr_1']);
    expect(reported).toEqual([]);

    busy = false;
    later(5 * 60_000);
    await job.processDue();
    expect(unread.size).toBe(0);
  });

  it('asks nothing more for a workspace for five minutes once GitHub did not answer for it, however many corrections it has', async () => {
    const { job, asked, later, unread } = reading({
      due: [
        ...Array.from({ length: 45 }, (_, at) =>
          conflictOf(`corr_a${String(at).padStart(2, '0')}`),
        ),
        ofOther('corr_b1'),
      ],
      patterns: [],
      pushes: async (workspace) => {
        if (workspace === WORKSPACE.value) {
          throw new UpstreamError('GitHub sent no answer', 'timeout');
        }
        return MOVED;
      },
    });

    await job.processDue();
    await job.processDue();

    expect(asked.of).toEqual(['ws_1', 'ws_2']);
    expect(unread.has('corr_b1')).toBe(false);

    later(4.5 * 60_000);
    await job.processDue();
    expect(asked.of).toHaveLength(2);
    later(0.5 * 60_000);
    await job.processDue();
    expect(asked.of).toEqual(['ws_1', 'ws_2', 'ws_1']);
  });

  it('puts off a workspace Spotlight has no access to for longer each time, asks once for all its corrections, and reads the others', async () => {
    let connected = false;
    const { job, unread, asked, later, reported } = reading({
      due: [conflict, conflictOf('corr_2'), ofOther('corr_3')],
      pushes: async (workspace) => {
        if (!connected && workspace === 'ws_1') {
          throw new NoRepositoryAccessError(new Error('suspended'));
        }
        return MOVED;
      },
    });

    await job.processDue();

    expect(asked.of).toEqual(['ws_1', 'ws_2']);
    expect([...unread.keys()]).toEqual(['corr_1', 'corr_2']);

    // Every minute for a day: after 1, 10 and 60 minutes, and then each hour.
    for (let minute = 0; minute < 24 * 60; minute += 1) {
      later(60_000);
      await job.processDue();
    }

    expect(asked.of.filter((each) => each === 'ws_1')).toHaveLength(26);
    expect(reported).toEqual([]);

    connected = true;
    later(60 * 60_000);
    await job.processDue();

    expect(unread.size).toBe(0);
  });

  it('puts off only the workspace whose GitHub allowance is kept for live work, until it resets, not before', async () => {
    const resetsAt = new Date(NOW.getTime() + 45 * 60_000);
    let kept = true;
    const { job, unread, asked, later } = reading({
      due: [conflict, conflictOf('corr_2'), ofOther('corr_3')],
      pushes: async (workspace) => {
        if (kept && workspace === 'ws_1') {
          throw new UpstreamLimitError(
            'GET /repos/acme/api/activity',
            resetsAt,
          );
        }
        return MOVED;
      },
    });

    await job.processDue();
    later(30 * 60_000);
    await job.processDue();

    expect(asked.of).toEqual(['ws_1', 'ws_2']);
    expect([...unread.keys()]).toEqual(['corr_1', 'corr_2']);

    kept = false;
    later(15 * 60_000);
    await job.processDue();

    expect(unread.size).toBe(0);
  });

  it('keeps what GitHub said when recording it fails, so the next pass does not ask GitHub again', async () => {
    const { job, asked, unread, later } = reading({
      patternsUnreadable: true,
    });

    await job.processDue();
    later(11 * 60_000);
    await job.processDue();

    expect(asked.count).toBe(1);
    expect(unread.get(conflict.id.value)).not.toBeNull();
  });

  it('tries it again later when GitHub does not answer, and leaves it the run’s when GitHub no longer has it', async () => {
    const unanswered = reading({
      pushes: async () => {
        throw new UpstreamError('GitHub', 'busy', 502, true);
      },
    });
    const refused = reading({
      pushes: async () => 'gone',
    });

    await unanswered.job.processDue();
    await refused.job.processDue();

    expect(unanswered.unread.size).toBe(1);
    expect(refused.unread.size).toBe(0);
    expect(refused.saved).toEqual([]);
  });

  it('leaves it unread and reads it a day later when GitHub’s activity does not reach the run’s pushes, never guessing it the run’s', async () => {
    const { job, unread, saved, asked, later } = reading({
      due: [conflict, conflictOf('corr_9')],
      pushes: async () => 'unknown',
    });

    await job.processDue();

    expect(asked.count).toBe(2);
    expect(unread.size).toBe(2);
    expect(saved).toEqual([]);

    later(60 * 60_000);
    await job.processDue();

    expect(asked.count).toBe(2);

    later(24 * 60 * 60_000);
    await job.processDue();

    expect(asked.count).toBe(4);
  });

  it('counts one day once when two passes ask GitHub at the same time', async () => {
    let bothAsked = (): void => {};
    const both = new Promise<void>((resolve) => {
      bothAsked = resolve;
    });
    const { job, unknownReads, asked } = reading({
      pushes: async () => {
        if (asked.count === 2) {
          bothAsked();
        }
        await both;
        return 'unknown';
      },
    });

    await Promise.all([job.processDue(), job.processDue()]);

    expect(asked.count).toBe(2);
    expect(unknownReads.get(conflict.id.value)).toBe(1);
  });

  it('stops asking after a week of days GitHub could not say, and shows the cause as unknown while it still counts against its run', async () => {
    const { job, unread, unknown, saved, asked, later } = reading({
      pushes: async () => 'unknown',
    });

    for (let day = 0; day < 6; day += 1) {
      await job.processDue();
      later(24 * 60 * 60_000 + 1);
    }

    expect(asked.count).toBe(6);
    expect(unknown.size).toBe(0);

    await job.processDue();

    expect(asked.count).toBe(7);
    expect([...unknown]).toEqual([conflict.id.value]);
    expect(unread.size).toBe(1);
    expect(saved).toEqual([]);

    later(30 * 24 * 60 * 60_000);
    await job.processDue();

    expect(asked.count).toBe(7);
  });

  it('dates a refusal once no other reading holds the team’s refusals', async () => {
    const { job, refusedTimes } = reading({
      pushes: async () => 'refused',
      lockedMs: 5_000,
    });

    await job.processDue();

    expect(refusedTimes).toEqual([new Date(NOW.getTime() + 5_000)]);
  });

  it('stops asking when GitHub refuses Spotlight the repository, tells the team once, and resolves that once GitHub answers', async () => {
    let refusing = true;
    const { job, unread, asked, later, now, notices } = reading({
      due: [conflict, conflictOf('corr_9')],
      pushes: async () => {
        if (refusing) {
          return 'refused';
        }
        return [{ ...MOVED[0], baseMoved: false }];
      },
    });

    await job.processDue();
    later(11 * 60_000);
    await job.processDue();

    expect(asked.count).toBe(2);
    expect(unread.size).toBe(2);
    expect(notices).toEqual(['unreadable:team_1']);

    refusing = false;
    later(60 * 60_000);
    await job.processDue();

    expect(unread.size).toBe(0);
    expect(notices).toEqual([
      'unreadable:team_1',
      `readable:team_1:${now().toISOString()}`,
      'readable:team_1:null',
    ]);
  });
});

describe('reading the outside cause of a message recorded earlier (R11-P3-18)', () => {
  const messageOf = (id: string, text: string) =>
    Correction.noted({
      id: CorrectionId.of(id),
      workspaceId: WORKSPACE,
      teamId: TeamId.of('team_1'),
      lineId: LINE,
      stationId: STATION,
      taskId: TASK,
      runId: RUN,
      source: 'message',
      key: `note:${id}`,
      text,
      place: null,
      pair: null,
      reviewedHead: null,
      notePosition: 3,
      author: UserId.of('user_1'),
      at: NOW,
    }).classifiedAs(
      patternClassification({
        key: 'retries',
        summary: 'People ask runs to try again.',
        type: 'station',
      }),
    );

  it('takes a bare retry out of its pattern as no correction, without asking GitHub', async () => {
    const retry = messageOf('corr_m1', 'The limit has reset; try again.');
    const { job, saved, savedPatterns, asked, notices } = reading({
      due: [retry],
      patterns: [patternOf(retry, conflict)],
    });

    await job.processDue();

    expect(saved).toMatchObject([
      { outside: 'retry', classified: true, faultsItsRun: false },
    ]);
    expect(
      savedPatterns.flatMap((each) =>
        each.members.map((member) => member.correctionId),
      ),
    ).toEqual([conflict.id]);
    expect(asked.count).toBe(0);
    expect(notices).toEqual([]);
  });

  it('takes a correction its team retracted out of its live pattern without asking GitHub (R11-P3-23)', async () => {
    const retracted = conflict.retractedBy(
      null,
      new Date('2026-12-12T02:19:00Z'),
    );
    const other = conflictOf('corr_2', TaskId.of('task_2'));
    const { job, unread, savedPatterns, groupings, asked } = reading({
      due: [retracted],
      patterns: [patternOf(retracted, other)],
    });
    unread.set(retracted.id.value, 'retracted');

    await job.processDue();

    expect(
      savedPatterns.flatMap((each) =>
        each.members.map((member) => member.correctionId),
      ),
    ).toEqual([other.id]);
    expect(unread.size).toBe(0);
    expect(groupings).toHaveLength(1);
    expect(asked.count).toBe(0);
  });

  it.each([
    ['the base did not move', [{ head: 'abc1234', baseMoved: false }]],
    ['Spotlight may not read the repository', 'refused'],
  ] as const)(
    'takes a correction retracted while GitHub was asked out of its pattern on the next pass, though GitHub said that %s',
    async (_, said) => {
      const other = conflictOf('corr_2', TaskId.of('task_2'));
      const { job, unread, savedPatterns } = reading({
        patterns: [patternOf(conflict, other)],
        pushes: async () => {
          unread.set(conflict.id.value, 'retracted');
          return said;
        },
      });

      await job.processDue();
      expect(savedPatterns).toEqual([]);

      await job.processDue();
      expect(
        savedPatterns.flatMap((each) =>
          each.members.map((member) => member.correctionId),
        ),
      ).toEqual([other.id]);
      expect(unread.size).toBe(0);
    },
  );

  it('reads an answer to a run that stopped outside its station as one', async () => {
    const answer = messageOf('corr_m2', 'Go ahead.');
    const { job, saved } = reading({
      due: [answer],
      patterns: [],
      stopAnswered: 'infrastructure',
    });

    await job.processDue();

    expect(saved).toMatchObject([{ outside: 'infrastructure-stop' }]);
  });

  it('leaves a message that says more than a retry the run’s', async () => {
    const said = messageOf('corr_m3', 'Try again, and add a CHANGELOG line.');
    const { job, saved, unread } = reading({ due: [said], patterns: [] });

    await job.processDue();

    expect(saved).toEqual([]);
    expect(unread.size).toBe(0);
  });
});

describe('a pass that starts while another is on its way', () => {
  it('reads a correction that comes before the place the other reached', async () => {
    const due = ['z1', 'z2', 'z3'].map((id) => conflictOf(id));
    let reachThird = (): void => {};
    let goOn = (): void => {};
    const third = new Promise<void>((resolve) => {
      reachThird = resolve;
    });
    const held = new Promise<void>((resolve) => {
      goOn = resolve;
    });
    let asked = 0;
    const { job, unread } = reading({
      due,
      pushes: async () => {
        asked += 1;

        if (asked === 3) {
          reachThird();
          await held;
        }

        return [{ head: 'abc1234', baseMoved: false }];
      },
    });
    const first = job.processDue();

    await third;
    due.unshift(conflictOf('a1'));
    unread.set('a1', null);
    await job.processDue();

    expect(unread.has('a1')).toBe(false);

    goOn();
    await first;
  });

  it('reads no cause after the one it is at once the process stops, and leaves the others on the queue', async () => {
    const stopping = new AbortController();
    const { job, asked } = reading({
      due: [conflict, conflictOf('corr_2')],
      patterns: [],
      pushes: async () => {
        stopping.abort();
        return MOVED;
      },
    });

    await job.processDue(stopping.signal);
    expect(asked.count).toBe(1);

    await job.processDue();
    expect(asked.count).toBe(2);
  });
});
