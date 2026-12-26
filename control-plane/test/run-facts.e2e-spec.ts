import type { ProjectRunFacts } from '@insights/application/services/project-run-facts.service';
import { RunAcceptance } from '@insights/application/services/run-acceptance.service';
import { PullRequestRecord } from '@insights/domain/aggregates/pull-request-record.aggregate';
import { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import { TaskActions } from '@insights/domain/aggregates/task-actions.aggregate';
import { TaskChangeShape } from '@insights/domain/aggregates/task-change-shape.aggregate';
import type { ScopedRemoval } from '@insights/domain/repositories/scoped-removal';
import { runFilterOf } from '@insights/domain/services/run-filter';
import { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import { Dismissal } from '@insights/domain/value-objects/dismissal.vo';
import { InsightsPeriod } from '@insights/domain/value-objects/insights-period.vo';
import { MeteredSpend } from '@insights/domain/value-objects/metered-spend.vo';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import { RunAgentConfig } from '@insights/domain/value-objects/run-agent-config.vo';
import { RunEnd } from '@insights/domain/value-objects/run-end.vo';
import { RunLocation } from '@insights/domain/value-objects/run-location.vo';
import { MemoryReference } from '@insights/domain/value-objects/run-memories.vo';
import { RunTools } from '@insights/domain/value-objects/run-tools.vo';
import { RunUsage } from '@insights/domain/value-objects/run-usage.vo';
import { StationPass } from '@insights/domain/value-objects/station-pass.vo';
import { TaskOpening } from '@insights/domain/value-objects/task-opening.vo';
import { DrizzleInsightsReader } from '@insights/infrastructure/persistence/drizzle/readers/insights.reader';
import { DrizzleStationFacts } from '@insights/infrastructure/persistence/drizzle/readers/station-facts.reader';
import type { DrizzlePullRequestRecordRepository } from '@insights/infrastructure/persistence/drizzle/repositories/pull-request-record.repository';
import type { DrizzleRunRecordRepository } from '@insights/infrastructure/persistence/drizzle/repositories/run-record.repository';
import type { DrizzleTaskActionsRepository } from '@insights/infrastructure/persistence/drizzle/repositories/task-actions.repository';
import type { DrizzleTaskChangeShapeRepository } from '@insights/infrastructure/persistence/drizzle/repositories/task-change-shape.repository';
import {
  pullRequestFact,
  pullRequestRecord,
  runFact,
  runRecord,
  taskChangeShape,
  taskAction,
} from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import { seenOf } from '@insights/pull-requests.fake-spec';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { DrizzleCorrectionRepository } from '@maintenance/infrastructure/persistence/drizzle/repositories/correction.repository';
import { correction } from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import type { Env } from '@platform/config/env.schema';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { DrizzleReading } from '@platform/persistence/drizzle/drizzle.reading';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { asc, eq } from 'drizzle-orm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { projectedInsights } from './support/insights-facts';

const WORKSPACE = WorkspaceId.of('workspace_facts');
const ELSEWHERE = WorkspaceId.of('workspace_elsewhere');
const TEAM = TeamId.of('team_facts');
const NEXT_DOOR = TeamId.of('team_next_door');
const PULL = PullRequestUrl.of('https://github.com/acme/api/pull/7');
const HOUR = 60 * 60_000;
const NOW = Date.now();
const at = (hoursAgo: number) => new Date(NOW - hoursAgo * HOUR);

let database: TestDatabase;
let facts: ProjectRunFacts;
let records: DrizzleRunRecordRepository;
let taskActions: DrizzleTaskActionsRepository;
let pullRequests: DrizzlePullRequestRecordRepository;
let shapes: DrizzleTaskChangeShapeRepository;

const ended = (
  runId: string,
  taskId: string,
  options: {
    workspaceId?: WorkspaceId;
    teamId?: TeamId;
    endedHoursAgo?: number;
    repositories?: readonly string[];
  } = {},
): RunRecord =>
  RunRecord.empty(RunId.of(runId), options.workspaceId ?? WORKSPACE).recordEnd(
    RunEnd.of({
      location: RunLocation.of({
        teamId: options.teamId ?? TEAM,
        lineId: LineId.of('line_1'),
        stationId: StationId.of('station_1'),
        taskId: TaskId.of(taskId),
      }),
      fingerprint: 'a'.repeat(64),
      agentFingerprint: 'a'.repeat(64),
      agentConfig: RunAgentConfig.of({
        harness: 'claude-code',
        model: 'opus',
        effort: null,
        profileKey: null,
        repositories: options.repositories ?? ['acme/api'],
        skills: ['grafana'],
      }),
      queuedAt: at((options.endedHoursAgo ?? 1) + 0.5),
      startedAt: at((options.endedHoursAgo ?? 1) + 0.25),
      endedAt: at(options.endedHoursAgo ?? 1),
      queuedMs: 15 * 60_000,
      runningMs: 10 * 60_000,
      ending: 'completed',
      failure: null,
      runNumber: 1,
    }),
  );

const withUsageRecorded = (record: RunRecord): RunRecord =>
  record.recordUsage(
    RunUsage.of({
      ms: 900_000,
      steps: 12,
      errors: 1,
      changedLines: 40,
      contextTokens: null,
      contextWindow: null,
      contextOverflowed: false,
      harnessCost: 1.25,
      harnessCurrency: 'USD',
      metered: MeteredSpend.NONE,
      tokens: {
        input: 1000,
        output: 200,
        cacheRead: null,
        cacheWrite: null,
      },
    }),
    RunTools.NONE,
  );

const opening = (taskId: string, teamId: TeamId): TaskActions =>
  TaskActions.empty(TaskId.of(taskId), WORKSPACE).recordOpen(
    TaskOpening.of({
      teamId,
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_1'),
      by: UserId.of('user_ada'),
      at: at(3),
    }),
  );

const opened = (
  taskId: string,
  teamId: TeamId,
  pullRequest = PULL,
  workspaceId = WORKSPACE,
): PullRequestRecord =>
  PullRequestRecord.noted(workspaceId, pullRequest).assignOwner({
    taskId: TaskId.of(taskId),
    teamId,
    openedAt: at(2),
  });

const mergedOnGitHub = (record: PullRequestRecord): PullRequestRecord =>
  record.seenAs(
    seenOf({
      number: Number(record.pullRequest.value.split('/').pop()),
      openedAt: at(2),
      state: 'merged',
      closedAt: at(0.1),
      updatedAt: at(0.1),
      firstReviewAt: at(1),
    }),
  );

const merged = (
  taskId: string,
  teamId: TeamId,
  pullRequest = PULL,
): PullRequestRecord => mergedOnGitHub(opened(taskId, teamId, pullRequest));

const elsewhere = () => {
  const context = new DrizzleContext(database.db);

  return { context, ...projectedInsights(context) };
};

const erased = async <A extends { delete(): A }>(
  aggregates: ScopedRemoval<A>,
  scope: DeletionScope,
): Promise<void> => {
  for (const each of await aggregates.ofScope(scope, 1_000)) {
    await aggregates.save(each.delete());
  }
};

const released = async (
  records: DrizzlePullRequestRecordRepository,
  scope: DeletionScope,
): Promise<void> => {
  for (const each of await records.ofScope(scope, 1_000)) {
    const kept = each.erasing(scope);

    if (kept === null) {
      await records.save(each.delete());
    } else if (kept !== each) {
      await records.save(kept);
    }
  }
};

const pullRequestOf = async (pullRequest = PULL): Promise<PullRequestRecord> =>
  present(await pullRequests.at(WORKSPACE, pullRequest));

const whileLocked = async (
  lock: (first: ReturnType<typeof elsewhere>) => Promise<void>,
  meanwhile: () => Promise<void>,
): Promise<void> => {
  const first = elsewhere();
  let done = false;
  let waiting: Promise<void> = Promise.resolve();

  await first.context.inTransaction(async () => {
    await lock(first);
    waiting = meanwhile().finally(() => {
      done = true;
    });
    waiting.catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(done).toBe(false);
  });
  await waiting;
};

const factOf = async (runId: string) => {
  const row = firstOf(
    await database.db.select().from(runFact).where(eq(runFact.runId, runId)),
  );

  return row ?? null;
};

const allFacts = () =>
  database.db.select().from(runFact).orderBy(asc(runFact.runId));

beforeAll(async () => {
  database = await openDatabase('run_facts');
  const projected = projectedInsights(new DrizzleContext(database.db));

  facts = projected.runFacts;
  records = projected.records;
  taskActions = projected.taskActions;
  pullRequests = projected.pullRequests;
  shapes = projected.shapes;
}, 60_000);

afterAll(async () => {
  await database.close();
});

beforeEach(async () => {
  await database.db.delete(runRecord);
  await database.db.delete(taskAction);
  await database.db.delete(pullRequestRecord);
  await database.db.delete(taskChangeShape);
  await database.db.delete(runFact);
  await database.db.delete(pullRequestFact);
});

const apart = () => {
  const kept = entriesApart(() => new Date());

  return { tasks: kept.apart.job('Run facts'), reported: kept.reported };
};

describe('run facts', () => {
  it('stores no fact for a run that has not ended', async () => {
    await records.add(RunRecord.empty(RunId.of('run_open'), WORKSPACE));

    expect(await factOf('run_open')).toBeNull();
  });

  it('writes a fact when a run ends, and follows every later change', async () => {
    await records.add(ended('run_1', 'task_1'));

    expect(await factOf('run_1')).toMatchObject({
      workspaceId: WORKSPACE.value,
      teamId: TEAM.value,
      stationId: 'station_1',
      ending: 'completed',
      ran: true,
      beganAt: at(1.25),
      usageRecorded: false,
      harnessCost: null,
    });

    const recorded = await records.of(RunId.of('run_1'));
    await records.save(
      withUsageRecorded(present(recorded)).recordAction(
        PersonAction.of('accepted', at(0.5), UserId.of('user_actor')),
      ),
    );

    expect(await factOf('run_1')).toMatchObject({
      usageRecorded: true,
      harnessCost: 1.25,
      harnessCurrency: 'USD',
      ms: 900_000,
      decidingAction: 'accepted',
      decidingActionAt: at(0.5),
      decidingActionBy: 'user_actor',
    });
    expect(
      (await records.of(RunId.of('run_1')))?.actions.decidingAction?.by,
    ).toEqual(UserId.of('user_actor'));
  });

  it('stores the memories a run was briefed with before it ended in its fact, and those it recalled after', async () => {
    const runId = RunId.of('run_briefed');
    await records.add(
      RunRecord.empty(runId, WORKSPACE, TaskId.of('task_b')).recordMemories(
        'briefed',
        [MemoryReference.of('mem_1')],
      ),
    );

    expect(await factOf('run_briefed')).toBeNull();

    const briefed = present(await records.of(runId));
    await records.save(
      briefed.recordEnd(present(ended('run_briefed', 'task_b').end)),
    );

    expect(await factOf('run_briefed')).toMatchObject({
      memories: { briefed: ['mem_1'], recalled: [] },
    });

    const finished = present(await records.of(runId));
    await records.save(
      finished.recordMemories('recalled', [MemoryReference.of('mem_2')]),
    );

    expect(await factOf('run_briefed')).toMatchObject({
      memories: { briefed: ['mem_1'], recalled: ['mem_2'] },
    });
  });

  it('takes who opened the task and how it was delivered from their own records', async () => {
    await records.add(ended('run_1', 'task_1'));
    await records.add(ended('run_2', 'task_1'));

    await taskActions.add(
      TaskActions.empty(TaskId.of('task_1'), WORKSPACE).recordOpen(
        TaskOpening.of({
          teamId: TEAM,
          lineId: LineId.of('line_1'),
          stationId: StationId.of('station_1'),
          by: UserId.of('user_ada'),
          at: at(3),
        }),
      ),
    );
    await pullRequests.add(opened('task_1', TEAM));

    expect(await factOf('run_2')).toMatchObject({
      openedById: 'user_ada',
      taskOpenedAt: at(3),
      pullRequest: PULL.value,
      pullRequestState: 'open',
    });

    await pullRequests.save(mergedOnGitHub(await pullRequestOf()));

    for (const runId of ['run_1', 'run_2']) {
      expect(await factOf(runId)).toMatchObject({
        pullRequestState: 'merged',
        pullRequestClosedAt: at(0.1),
      });
    }
  });

  it('takes no opener or pull request from another workspace’s records of the same task', async () => {
    await taskActions.add(
      TaskActions.empty(TaskId.of('task_x'), ELSEWHERE).recordOpen(
        TaskOpening.of({
          teamId: TEAM,
          lineId: LineId.of('line_1'),
          stationId: StationId.of('station_1'),
          by: UserId.of('user_ada'),
          at: at(3),
        }),
      ),
    );
    await pullRequests.add(opened('task_x', TEAM, PULL, ELSEWHERE));
    await records.add(ended('run_x', 'task_x'));

    expect(await factOf('run_x')).toMatchObject({
      openedById: null,
      taskOpenedAt: null,
      pullRequest: null,
      pullRequestState: null,
    });
  });

  it('stores both changes when a run and its task’s pull request change at once', async () => {
    await records.add(ended('run_1', 'task_1'));
    await pullRequests.add(opened('task_1', TEAM));
    const pullRequestOfTask = await pullRequestOf();
    const second = elsewhere();

    await whileLocked(
      async (first) =>
        first.records.save(
          withUsageRecorded(present(await first.records.of(RunId.of('run_1')))),
        ),
      () => second.pullRequests.save(mergedOnGitHub(pullRequestOfTask)),
    );

    expect(await factOf('run_1')).toMatchObject({
      harnessCost: 1.25,
      pullRequestState: 'merged',
    });
  });

  it('sees a task’s first run that ends while its pull request is merged', async () => {
    await pullRequests.add(opened('task_1', TEAM));
    const pullRequestOfTask = await pullRequestOf();
    const second = elsewhere();

    await whileLocked(
      (first) => first.records.add(ended('run_1', 'task_1')),
      () => second.pullRequests.save(mergedOnGitHub(pullRequestOfTask)),
    );

    expect(await factOf('run_1')).toMatchObject({ pullRequestState: 'merged' });
  });

  it('deletes a team’s runs, and the openings and pull requests of its tasks wherever their runs are', async () => {
    await records.add(ended('run_ours', 'task_ours'));
    await records.add(
      ended('run_shared', 'task_shared', { teamId: NEXT_DOOR }),
    );
    await records.add(
      ended('run_theirs', 'task_theirs', { teamId: NEXT_DOOR }),
    );
    for (const [taskId, teamId, number] of [
      ['task_ours', TEAM, 7],
      ['task_shared', TEAM, 8],
      ['task_theirs', NEXT_DOOR, 9],
    ] as const) {
      await taskActions.add(opening(taskId, teamId));
      await pullRequests.add(
        merged(
          taskId,
          teamId,
          PullRequestUrl.of(`https://github.com/acme/api/pull/${number}`),
        ),
      );
    }

    const team = DeletionScope.ofTeam(WORKSPACE, TEAM);

    await erased(records, team);
    await erased(taskActions, team);
    await released(pullRequests, team);

    expect(await factOf('run_ours')).toBeNull();
    expect(await factOf('run_shared')).toMatchObject({
      teamId: NEXT_DOOR.value,
      openedById: null,
      pullRequestState: null,
      pullRequest: null,
    });
    expect(await factOf('run_theirs')).toMatchObject({
      openedById: 'user_ada',
      pullRequestState: 'merged',
    });
  });

  it('stores no fact for a deleted team’s run when its pull request changes meanwhile', async () => {
    await records.add(ended('run_1', 'task_1'));
    await pullRequests.add(opened('task_1', TEAM));
    const pullRequestOfTask = await pullRequestOf();
    const second = elsewhere();

    await whileLocked(
      (first) => erased(first.records, DeletionScope.ofTeam(WORKSPACE, TEAM)),
      () => second.pullRequests.save(mergedOnGitHub(pullRequestOfTask)),
    );

    expect(await factOf('run_1')).toBeNull();
  });

  it('keeps a deleted pull request deleted when the task’s opening changes meanwhile', async () => {
    await records.add(ended('run_1', 'task_1', { teamId: NEXT_DOOR }));
    await pullRequests.add(merged('task_1', TEAM));
    const second = elsewhere();

    await whileLocked(
      (first) =>
        released(first.pullRequests, DeletionScope.ofTeam(WORKSPACE, TEAM)),
      () => second.taskActions.add(opening('task_1', NEXT_DOOR)),
    );

    expect(await factOf('run_1')).toMatchObject({
      openedById: 'user_ada',
      pullRequestState: null,
    });
  });

  it('deletes the facts of the runs it deletes', async () => {
    await records.add(ended('run_1', 'task_1'));
    await records.add(ended('run_2', 'task_2'));
    await records.add(ended('run_3', 'task_3', { workspaceId: ELSEWHERE }));

    await erased(records, DeletionScope.ofTask(WORKSPACE, TaskId.of('task_1')));
    expect((await allFacts()).map((each) => each.runId)).toEqual([
      'run_2',
      'run_3',
    ]);

    await erased(records, DeletionScope.ofWorkspace(WORKSPACE));
    expect((await allFacts()).map((each) => each.runId)).toEqual(['run_3']);
  });

  it('repairs facts that drifted from their runs, and only those', async () => {
    await records.add(ended('run_1', 'task_1'));
    await records.add(ended('run_2', 'task_2'));
    await records.add(ended('run_3', 'task_3'));
    await records.add(ended('run_old', 'task_4', { endedHoursAgo: 24 * 10 }));
    const healthy = await allFacts();

    await database.db
      .update(runFact)
      .set({ harnessCost: 99 })
      .where(eq(runFact.runId, 'run_1'));
    await database.db.delete(runFact).where(eq(runFact.runId, 'run_2'));
    await database.db
      .update(runFact)
      .set({ harnessCost: 99 })
      .where(eq(runFact.runId, 'run_old'));

    const drift = await facts.repairEndedSince(at(24 * 3), apart().tasks);

    expect(drift.checked).toBe(3);
    expect([...drift.repaired].sort()).toEqual(['run_1', 'run_2']);
    expect(
      (await allFacts()).filter((each) => each.runId !== 'run_old'),
    ).toEqual(healthy.filter((each) => each.runId !== 'run_old'));
    expect((await factOf('run_old'))?.harnessCost).toBe(99);
  });

  it('finds nothing to repair when every fact matches its run', async () => {
    await records.add(ended('run_1', 'task_1'));

    expect(await facts.repairEndedSince(at(24 * 3), apart().tasks)).toEqual({
      checked: 1,
      repaired: [],
    });
  });

  it('repairs the facts behind a run whose record cannot be read, and reports that one', async () => {
    await records.add(ended('run_1', 'task_1'));
    await records.add(ended('run_2', 'task_2', { workspaceId: ELSEWHERE }));
    await database.db.update(runFact).set({ harnessCost: 99 });
    await database.db
      .update(runRecord)
      .set({ harness: null })
      .where(eq(runRecord.runId, 'run_1'));
    const { tasks, reported } = apart();

    const drift = await facts.repairEndedSince(at(24 * 3), tasks);

    expect(drift).toEqual({ checked: 2, repaired: ['run_2'] });
    expect(reported).toMatchObject([{ about: { taskId: 'task_1' } }]);
  });

  it.each(['repair', 'backfill'] as const)(
    'goes on past a run whose fact cannot be made in the %s, and reports it',
    async (step) => {
      await records.add(ended('run_1', 'task_1'));
      await records.add(ended('run_2', 'task_2', { workspaceId: ELSEWHERE }));
      await database.db
        .update(runFact)
        .set({ harnessCost: 99, stationOutcome: null });

      const { tasks, reported } = apart();
      const made = RunRecord.prototype.factWith;
      const failing = vi
        .spyOn(RunRecord.prototype, 'factWith')
        .mockImplementation(function (this: RunRecord, ...given) {
          if (this.runId.value === 'run_1') {
            throw new Error('cannot be made');
          }
          return made.apply(this, given);
        });

      try {
        await (step === 'repair'
          ? facts.repairEndedSince(at(24 * 3), tasks)
          : facts.projectWithoutStationOutcome(tasks));

        expect((await factOf('run_1'))?.harnessCost).toBe(99);
        expect((await factOf('run_2'))?.harnessCost).not.toBe(99);
        expect(reported).toMatchObject([{ about: { taskId: 'task_1' } }]);
        // Left out while it rests, so it does not fill the page.
        expect(await facts.projectWithoutStationOutcome(tasks)).toBe(0);
      } finally {
        failing.mockRestore();
      }
    },
  );

  it('reaches the runs behind more tasks that fail than one batch of the backfill holds', async () => {
    for (let index = 0; index < 101; index += 1) {
      const nth = String(index).padStart(3, '0');
      await records.add(ended(`run_a${nth}`, `task_a${nth}`));
    }
    await records.add(ended('run_b', 'task_b', { workspaceId: ELSEWHERE }));
    await database.db
      .update(runFact)
      .set({ harnessCost: 99, stationOutcome: null });
    const { tasks } = apart();
    const made = RunRecord.prototype.factWith;
    const failing = vi
      .spyOn(RunRecord.prototype, 'factWith')
      .mockImplementation(function (this: RunRecord, ...given) {
        if (this.runId.value !== 'run_b') {
          throw new Error('cannot be made');
        }
        return made.apply(this, given);
      });

    try {
      expect(await facts.projectWithoutStationOutcome(tasks)).toBe(100);
      expect(await facts.projectWithoutStationOutcome(tasks)).toBe(2);
      expect((await factOf('run_b'))?.harnessCost).not.toBe(99);
    } finally {
      failing.mockRestore();
    }
  });

  it('rebuilds a workspace from its runs, in chunks', async () => {
    await database.db.insert(runRecord).values(
      Array.from({ length: 1_205 }, (_, index) => ({
        runId: `run_${String(index).padStart(5, '0')}`,
        workspaceId: WORKSPACE.value,
        teamId: TEAM.value,
        lineId: 'line_1',
        stationId: 'station_1',
        taskId: `task_${index}`,
        harness: 'claude-code',
        repositories: [],
        skills: [],
        endedAt: at(1),
        ending: 'completed' as const,
        runNumber: 1,
      })),
    );
    await records.add(ended('run_gone', 'task_gone'));
    await database.db.delete(runRecord).where(eq(runRecord.runId, 'run_gone'));

    const rebuilt = await facts.rebuild({
      kind: 'workspace',
      workspaceId: WORKSPACE,
    });

    expect(rebuilt).toBe(1_205);
    expect(await factOf('run_gone')).toBeNull();
    expect(await allFacts()).toHaveLength(1_205);
  });

  it('counts the spend of the runs on one repository in one slice and one link, whatever case each run names it in, and drills down to them all', async () => {
    await records.add(
      withUsageRecorded(
        ended('run_1', 'task_1', {
          endedHoursAgo: 2,
          repositories: ['acme/api'],
        }),
      ),
    );
    await records.add(
      withUsageRecorded(
        ended('run_2', 'task_2', {
          endedHoursAgo: 1,
          repositories: ['Acme/API'],
        }),
      ),
    );
    const reader = new DrizzleInsightsReader(
      new DrizzleReading(
        database.db,
        partial<Env>({
          DATABASE_READ_TIMEOUT_MS: 15_000,
        }),
      ),
    );
    const window = { from: at(24), to: at(0) };

    const { current } = await reader.costCounts({
      workspaceId: WORKSPACE,
      teamId: TEAM,
      period: InsightsPeriod.of('7d', new Date(NOW)),
    });
    const listed = await reader.runPage({
      window: { workspaceId: WORKSPACE, teamId: TEAM, ...window },
      filter: runFilterOf(
        {
          lineId: null,
          stationId: null,
          outcome: null,
          harness: null,
          model: { kind: 'any' },
          repository: { kind: 'is', value: 'acme/api' },
          fingerprint: null,
          taskId: null,
          taskIds: null,
          personId: null,
          day: null,
          week: null,
          skillEnabled: null,
          skillUsed: null,
          server: null,
          serverFailed: null,
          failedAfter: null,
          dismissedTool: null,
          dismissedServer: { kind: 'any' },
          pullRequestState: null,
          humanAction: null,
          resolution: null,
          asked: false,
        },
        window,
      ),
      offset: 0,
      limit: 10,
    });

    expect(
      current.shares
        .filter((each) => each.part === 'repository')
        .map(({ key, amount, runs }) => ({ key, amount, runs })),
    ).toEqual([{ key: 'acme/api', amount: 2.5, runs: 2 }]);
    expect(
      current.links
        .filter((each) => each.target.kind === 'repository')
        .map((each) => [each.target.key, each.amount]),
    ).toEqual([['acme/api', 2.5]]);
    expect(listed.runs.map((each) => each.runId).sort()).toEqual([
      'run_1',
      'run_2',
    ]);
  });

  it('stores how the run ended as its rules say, the size of its change, and whether it ran its config', async () => {
    await records.add(
      withUsageRecorded(ended('run_1', 'task_1')).supersededByItsTask(at(0.5)),
    );
    await records.add(
      RunRecord.empty(RunId.of('run_2'), WORKSPACE).recordEnd(
        RunEnd.of({
          ...present(ended('run_2', 'task_2').end),
          location: present(ended('run_2', 'task_2').end).location,
          fingerprint: 'a'.repeat(64),
          agentFingerprint: 'a'.repeat(64),
          agentConfig: present(ended('run_2', 'task_2').end).agentConfig,
          startedAt: null,
          queuedMs: 0,
          runningMs: 0,
          ending: 'cancelled',
        }),
      ),
    );

    expect(await factOf('run_1')).toMatchObject({
      endedAs: 'completed',
      ending: 'superseded',
      ran: true,
      ranAConfig: true,
      size: 'small',
      queuedMs: 15 * 60_000,
      runningMs: 10 * 60_000,
    });
    expect(await factOf('run_2')).toMatchObject({
      endedAs: 'cancelled',
      ending: 'cancelled',
      ran: false,
      ranAConfig: false,
      size: null,
      queuedMs: null,
      runningMs: null,
    });
  });

  it('stores each run’s resolution and follows it as its task’s pull request merges and people act', async () => {
    await records.add(ended('run_1', 'task_1'));
    await records.add(ended('run_2', 'task_2'));
    await records.add(ended('run_3', 'task_3'));
    await pullRequests.add(opened('task_1', TEAM));

    expect(await factOf('run_1')).toMatchObject({ resolution: 'other' });

    await pullRequests.save(mergedOnGitHub(await pullRequestOf()));
    await records.save(
      present(await records.of(RunId.of('run_2'))).passTo(
        StationPass.of(StationId.of('station_2'), at(0.4)),
      ),
    );
    await records.save(
      present(await records.of(RunId.of('run_3'))).recordAction(
        PersonAction.of('sent-back', at(0.4), UserId.of('user_actor')),
      ),
    );

    expect(await factOf('run_1')).toMatchObject({ resolution: 'accepted' });
    expect(await factOf('run_2')).toMatchObject({ resolution: 'moved-on' });
    expect(await factOf('run_3')).toMatchObject({ resolution: 'sent-back' });
  });

  it('follows a superseding, a pass and a dismissal received after the run ended', async () => {
    await records.add(ended('run_1', 'task_1'));
    const recorded = present(await records.of(RunId.of('run_1')));

    await records.save(
      recorded
        .supersededByItsTask(at(0.5))
        .passTo(StationPass.of(StationId.of('station_2'), at(0.4)))
        .dismissed(Dismissal.of({ tool: 'merge', server: null, at: at(0.3) })),
    );

    expect(await factOf('run_1')).toMatchObject({
      ending: 'superseded',
      resolution: 'other',
      supersededAt: at(0.5),
      passedTo: 'station_2',
      dismissals: [{ tool: 'merge', server: null, at: at(0.3).toISOString() }],
    });
  });

  it('takes the latest pull request a task opened as the task’s own', async () => {
    const later = PullRequestUrl.of('https://github.com/acme/api/pull/8');
    await records.add(ended('run_1', 'task_1'));
    await pullRequests.add(merged('task_1', TEAM));
    await pullRequests.add(
      PullRequestRecord.noted(WORKSPACE, later).assignOwner({
        taskId: TaskId.of('task_1'),
        teamId: TEAM,
        openedAt: at(0.05),
      }),
    );

    expect(await factOf('run_1')).toMatchObject({
      pullRequest: later.value,
      pullRequestState: 'open',
    });
  });

  it('stores what kind of pull request it is, who made it, its review rounds and when it merged', async () => {
    const people = PullRequestUrl.of('https://github.com/acme/api/pull/8');
    await pullRequests.add(
      PullRequestRecord.noted(WORKSPACE, people).seenAs(
        seenOf({
          number: 8,
          title: 'Bump lodash',
          reviewRounds: 3,
          state: 'merged',
          closedAt: at(0.2),
          updatedAt: at(0.2),
        }),
      ),
    );
    await pullRequests.add(
      opened('task_1', TEAM).seenAs(
        seenOf({ title: 'Something', branch: 'fix/login', reviewRounds: 1 }),
      ),
    );

    const factFor = async (url: PullRequestUrl) =>
      (
        await database.db
          .select()
          .from(pullRequestFact)
          .where(eq(pullRequestFact.pullRequest, url.value))
      )[0];

    expect(await factFor(people)).toMatchObject({
      type: 'chore',
      madeBy: 'people',
      rounds: '3+',
      mergedAt: at(0.2),
    });
    expect(await factFor(PULL)).toMatchObject({
      type: 'fix',
      madeBy: 'spotlight',
      rounds: '1',
      mergedAt: null,
    });

    await shapes.add(
      TaskChangeShape.create({
        taskId: TaskId.of('task_1'),
        workspaceId: WORKSPACE,
        teamId: TEAM,
        shape: {
          repository: null,
          stackStartedAt: at(0.2),
          changeTitles: ['Add uploads', 'Add retries'],
          changeIntents: ['', ''],
          at: at(0.1),
        },
      }),
    );

    expect(await factFor(PULL)).toMatchObject({ type: 'feature' });

    await released(
      pullRequests,
      DeletionScope.ofTask(WORKSPACE, TaskId.of('task_1')),
    );

    expect(await factFor(PULL)).toMatchObject({ madeBy: 'people' });
  });

  it('types each pull request of a task from the change stack of its own repository', async () => {
    const web = PullRequestUrl.of('https://github.com/acme/web/pull/9');
    await pullRequests.add(
      opened('task_1', TEAM).seenAs(
        seenOf({ title: 'Something', reviewRounds: 1 }),
      ),
    );
    await pullRequests.add(
      opened('task_1', TEAM, web).seenAs(
        seenOf({ number: 9, title: 'Something', reviewRounds: 1 }),
      ),
    );
    const shapeIn = (repository: string, title: string) => ({
      repository,
      stackStartedAt: at(0.3),
      changeTitles: [title],
      changeIntents: [''],
      at: at(0.2),
    });
    await shapes.add(
      TaskChangeShape.create({
        taskId: TaskId.of('task_1'),
        workspaceId: WORKSPACE,
        teamId: TEAM,
        shape: shapeIn('api', 'Fix the upload retry'),
      }),
    );
    const stored = await shapes.forTask(TaskId.of('task_1'));
    if (!stored) throw new Error('not stored');
    await shapes.save(stored.withShape(shapeIn('web', 'Add an upload button')));

    const typeOf = async (url: PullRequestUrl) =>
      (
        await database.db
          .select({ type: pullRequestFact.type })
          .from(pullRequestFact)
          .where(eq(pullRequestFact.pullRequest, url.value))
      )[0]?.type;

    expect(await typeOf(PULL)).toBe('fix');
    expect(await typeOf(web)).toBe('feature');
  });

  it('excuses a run whose work came back only when every send-back of it had an outside cause, as maintenance read it (R11-P3-34)', async () => {
    await database.db.delete(correction);
    const corrections = new DrizzleCorrectionRepository(
      new DrizzleContext(database.db),
      { dispatch: async () => undefined },
    );
    const sentBack = (runId: string, taskId: string, key: string) =>
      Correction.noted({
        id: CorrectionId.of(`corr_${runId}_${key}`),
        workspaceId: WORKSPACE,
        teamId: TEAM,
        lineId: LineId.of('line_1'),
        stationId: StationId.of('station_1'),
        taskId: TaskId.of(taskId),
        runId: RunId.of(runId),
        source: 'agent-review',
        key,
        text: 'Resolve the conflict with main.',
        place: null,
        pair: null,
        reviewedHead: null,
        notePosition: null,
        author: null,
        at: at(2.5),
      });

    for (const [runId, taskId] of [
      ['run_moved', 'task_moved'],
      ['run_own', 'task_own'],
    ] as const) {
      await records.add(
        ended(runId, taskId, { endedHoursAgo: 3 }).passTo(
          StationPass.of(StationId.of('station_2'), at(3)),
        ),
      );
      await records.add(ended(`${runId}_again`, taskId, { endedHoursAgo: 1 }));
    }
    await corrections.add(
      sentBack(
        'run_moved',
        'task_moved',
        'agent-review:run_cr_1',
      ).causedOutside('base-moved'),
    );
    await corrections.add(
      sentBack('run_own', 'task_own', 'agent-review:run_cr_2').causedOutside(
        'base-moved',
      ),
    );
    await corrections.add(sentBack('run_own', 'task_own', 'comment:9'));

    await facts.ofRuns([RunId.of('run_moved'), RunId.of('run_own')]);

    expect((await factOf('run_moved'))?.stationOutcome).toBe('succeeded');
    // Its work still came back; the send-back's cause is stored beside it.
    const moved = await factOf('run_moved');

    expect(moved?.followedAt).toBeInstanceOf(Date);
    expect(moved?.sendBackCause).toBe('base-moved');
    expect((await factOf('run_own'))?.sendBackCause).toBeNull();
    expect((await factOf('run_own'))?.stationOutcome).toBe('came-back');

    // A fact stored before the send-back's cause came is projected again before calibration reads it, never taken for a success or a failure on stale fields.
    await database.db
      .update(runFact)
      .set({ stationOutcome: null, sendBackCause: null })
      .where(eq(runFact.runId, 'run_moved'));
    const acceptance = new RunAcceptance(
      new DrizzleStationFacts(new DrizzleContext(database.db)),
      facts,
    );

    expect([...(await acceptance.cameBack(['run_moved', 'run_own']))]).toEqual([
      'run_own',
    ]);
    expect((await factOf('run_moved'))?.stationOutcome).toBe('succeeded');

    // The team retracts the finding of its own: calibration reads the cause as it is now, though Insights was not yet asked to judge the run again.
    const own = (await corrections.ofRuns([RunId.of('run_own')])).find(
      (each) => each.key === 'comment:9',
    );

    await corrections.save(
      present(own).retractedBy(UserId.of('user_actor'), at(0.5)),
    );

    expect([...(await acceptance.cameBack(['run_moved', 'run_own']))]).toEqual(
      [],
    );
    expect(await factOf('run_own')).toMatchObject({
      sendBackCause: 'base-moved',
      stationOutcome: 'succeeded',
    });
  });

  it('stores each run’s station outcome by the station-success rule, projects again facts stored without one, and counts them per station', async () => {
    await records.add(
      ended('run_1', 'task_1', { endedHoursAgo: 3 }).passTo(
        StationPass.of(StationId.of('station_2'), at(3)),
      ),
    );
    await records.add(
      ended('run_2', 'task_1', { endedHoursAgo: 1 }).passTo(
        StationPass.of(StationId.of('station_2'), at(1)),
      ),
    );
    await records.add(
      ended('run_3', 'task_2').recordAction(
        PersonAction.of('sent-back', at(0.4), UserId.of('user_actor')),
      ),
    );
    const outcomes = async () =>
      Promise.all(
        ['run_1', 'run_2', 'run_3'].map(
          async (runId) => (await factOf(runId))?.stationOutcome,
        ),
      );

    expect(await outcomes()).toEqual(['came-back', 'succeeded', 'came-back']);

    await database.db.update(runFact).set({ stationOutcome: null });

    expect(await facts.projectWithoutStationOutcome(apart().tasks)).toBe(3);
    expect(await outcomes()).toEqual(['came-back', 'succeeded', 'came-back']);
    expect(await facts.projectWithoutStationOutcome(apart().tasks)).toBe(0);

    const counts = await new DrizzleInsightsReader(
      new DrizzleReading(
        database.db,
        partial<Env>({ DATABASE_READ_TIMEOUT_MS: 15_000 }),
      ),
    ).stationCounts({
      workspaceId: WORKSPACE,
      teamId: TEAM,
      period: InsightsPeriod.of('7d', new Date(NOW)),
    });

    expect(counts.team.current.stationOutcomes).toEqual({
      succeeded: 1,
      cameBack: 2,
      noVerdict: 0,
    });
    expect(counts.team.current.resolutions.sentBack).toBe(1);
  });

  it('marks a run followed once the station’s next run on its task completes', async () => {
    await records.add(ended('run_1', 'task_1', { endedHoursAgo: 2 }));

    expect(await factOf('run_1')).toMatchObject({ followedAt: null });

    await records.add(ended('run_2', 'task_1', { endedHoursAgo: 1 }));

    expect(await factOf('run_1')).toMatchObject({ followedAt: at(1) });
    expect(await factOf('run_2')).toMatchObject({ followedAt: null });
  });

  it('does not mark a run followed by the run its work came back for because the pull request’s base moved after the push, and does for a conflict of the head as pushed', async () => {
    const OTHER = PullRequestUrl.of('https://github.com/acme/api/pull/8');

    await records.add(ended('run_1', 'task_1', { endedHoursAgo: 3 }));
    await records.add(ended('run_3', 'task_2', { endedHoursAgo: 3 }));
    await pullRequests.add(opened('task_1', TEAM));
    await pullRequests.add(opened('task_2', TEAM, OTHER));
    // Spotlight said the first conflicts because its base took work; the second conflicted as pushed, which Insights does not keep.
    await pullRequests.save(
      (await pullRequestOf()).conflicted({ baseMoved: true, at: at(2) }),
    );
    await records.add(ended('run_2', 'task_1', { endedHoursAgo: 1 }));
    await records.add(ended('run_4', 'task_2', { endedHoursAgo: 1 }));

    expect(await factOf('run_1')).toMatchObject({ followedAt: null });
    expect(await factOf('run_3')).toMatchObject({ followedAt: at(1) });
  });

  it('keeps a run followed, and not accepted, when its task’s pull request merges after the station’s next run', async () => {
    await records.add(ended('run_1', 'task_1', { endedHoursAgo: 2 }));
    await records.add(ended('run_2', 'task_1', { endedHoursAgo: 1 }));
    await pullRequests.add(opened('task_1', TEAM));
    await pullRequests.save(mergedOnGitHub(await pullRequestOf()));

    expect(await factOf('run_1')).toMatchObject({
      followedAt: at(1),
      pullRequestState: 'merged',
      resolution: 'other',
    });
    expect(await factOf('run_2')).toMatchObject({
      followedAt: null,
      pullRequestState: 'merged',
      resolution: 'accepted',
    });
  });

  it('lists a failed run its task superseded as superseded, not among the failed runs', async () => {
    const failed = (runId: string, taskId: string) =>
      RunRecord.empty(RunId.of(runId), WORKSPACE).recordEnd(
        RunEnd.of({
          ...present(ended(runId, taskId).end),
          location: present(ended(runId, taskId).end).location,
          fingerprint: 'a'.repeat(64),
          agentFingerprint: 'a'.repeat(64),
          agentConfig: present(ended(runId, taskId).end).agentConfig,
          queuedMs: 15 * 60_000,
          runningMs: 10 * 60_000,
          ending: 'failed',
        }),
      );
    await records.add(failed('run_failed', 'task_1'));
    await records.add(
      failed('run_superseded', 'task_2').supersededByItsTask(at(0.5)),
    );
    const reader = new DrizzleInsightsReader(
      new DrizzleReading(
        database.db,
        partial<Env>({
          DATABASE_READ_TIMEOUT_MS: 15_000,
        }),
      ),
    );
    const window = { from: at(24), to: at(0) };
    const listed = (outcome: string) =>
      reader.runPage({
        window: { workspaceId: WORKSPACE, teamId: TEAM, ...window },
        filter: runFilterOf(
          {
            lineId: null,
            stationId: null,
            outcome,
            harness: null,
            model: { kind: 'any' },
            repository: { kind: 'any' },
            fingerprint: null,
            taskId: null,
            taskIds: null,
            personId: null,
            day: null,
            week: null,
            skillEnabled: null,
            skillUsed: null,
            server: null,
            serverFailed: null,
            failedAfter: null,
            dismissedTool: null,
            dismissedServer: { kind: 'any' },
            pullRequestState: null,
            humanAction: null,
            resolution: null,
            asked: false,
          },
          window,
        ),
        offset: 0,
        limit: 10,
      });

    expect(
      (await listed('failed')).runs.map((each) => [each.runId, each.ending]),
    ).toEqual([['run_failed', 'failed']]);
    expect(
      (await listed('superseded')).runs.map((each) => [
        each.runId,
        each.ending,
      ]),
    ).toEqual([['run_superseded', 'superseded']]);
  });

  it('lists a run by its deciding action once a person decides it after answering, and by Answered until then', async () => {
    const person = UserId.of('user_actor');
    await records.add(
      ended('run_answered', 'task_1', { endedHoursAgo: 2 }).recordAction(
        PersonAction.of('answered', at(1), person),
      ),
    );
    await records.add(
      ended('run_decided', 'task_2', { endedHoursAgo: 2 })
        .recordAction(PersonAction.of('answered', at(1), person))
        .recordAction(PersonAction.of('started', at(0.5), person)),
    );
    const reader = new DrizzleInsightsReader(
      new DrizzleReading(
        database.db,
        partial<Env>({
          DATABASE_READ_TIMEOUT_MS: 15_000,
        }),
      ),
    );
    const window = { from: at(24), to: at(0) };
    const listed = async (humanAction: string) =>
      (
        await reader.runPage({
          window: { workspaceId: WORKSPACE, teamId: TEAM, ...window },
          filter: runFilterOf(
            {
              lineId: null,
              stationId: null,
              outcome: null,
              harness: null,
              model: { kind: 'any' },
              repository: { kind: 'any' },
              fingerprint: null,
              taskId: null,
              taskIds: null,
              personId: null,
              day: null,
              week: null,
              skillEnabled: null,
              skillUsed: null,
              server: null,
              serverFailed: null,
              failedAfter: null,
              dismissedTool: null,
              dismissedServer: { kind: 'any' },
              pullRequestState: null,
              humanAction,
              resolution: null,
              asked: false,
            },
            window,
          ),
          offset: 0,
          limit: 10,
        })
      ).runs.map((each) => each.runId);

    expect(await listed('answered')).toEqual(['run_answered']);
    expect(await listed('started')).toEqual(['run_decided']);
  });
});
