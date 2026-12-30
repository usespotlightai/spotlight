import { AsyncLocalStorage } from 'node:async_hooks';
import { randomInt, randomUUID } from 'node:crypto';

import { AgentPushNotKeptError } from '@maintenance/application/errors/agent-push-not-kept.error';
import {
  CORRECTION_GROUPER,
  type CorrectionGrouperPort,
  type GroupingRequest,
  type SameMistake,
} from '@maintenance/application/ports/correction-grouper.port';
import {
  LINES,
  type LinesPort,
  type MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import {
  PUSHES_ON_BASE,
  type PushesOnBasePort,
} from '@maintenance/application/ports/pushes-on-base.port';
import {
  ROUTES,
  type RoutesPort,
  type SearchRoute,
  type SearchWithdrawal,
} from '@maintenance/application/ports/routes.port';
import {
  type AwaitedHandBack,
  type CompletedTask,
  type CorrectedTask,
  type FiledMaintenanceTask,
  type NoteAt,
  type HandoverNote,
  type PersonNote,
  type ProducingRun,
  WORK,
  type WorkPort,
} from '@maintenance/application/ports/work.port';
import { AttributeCorrections } from '@maintenance/application/services/attribute-corrections.service';
import { EraseMaintenance } from '@maintenance/application/services/erase-maintenance.service';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import { GroupCorrections } from '@maintenance/application/services/group-corrections.service';
import { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import { ReadOutsideCauses } from '@maintenance/application/services/read-outside-causes.service';
import { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import {
  ESTIMATED_SESSION_USD,
  GROUPING_CAP_PER_LINE_USD,
  nextMonthStart,
  reported,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  CORRECTIONS,
  type CorrectionRepository,
} from '@maintenance/domain/repositories/correction.repository';
import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import {
  TASK_GROUPINGS,
  type TaskGroupingRepository,
} from '@maintenance/domain/repositories/task-grouping.repository';
import type {
  MergedPullRequest,
  MergedTask,
} from '@maintenance/domain/services/addressed-corrections';
import type {
  PushOnBase,
  RepositoryPushes,
} from '@maintenance/domain/services/outside-cause';
import {
  NOT_A_PATTERN,
  patternClassification,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { RunTrigger } from '@maintenance/domain/value-objects/run-trigger';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  TRANSACTION,
  type TransactionPort,
} from '@shared-kernel/application/ports/transaction.port';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import {
  MAX_JOB_ATTEMPTS,
  MAX_WAIT_MS,
} from '@shared-kernel/domain/value-objects/pending-job.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import {
  NOTICE_REPOSITORY,
  type NoticeRepository,
} from '@work/domain/repositories/notice.repository';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, inArray, isNotNull, isNull, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { insertStations, projectStations } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

const AT = new Date(Date.now() - 60 * 60 * 1000);

const PULL_REQUEST = 'https://github.com/acme/api/pull/41';

const OTHER_PULL_REQUEST = 'https://github.com/acme/api/pull/42';

const never = (): never => {
  throw new Error('the fix task is gone');
};

interface PatternBody {
  readonly id: string;
  readonly key: string;
  readonly state: string;
  readonly seen: number;
  readonly tasks: number;
  readonly route: {
    readonly kind: string;
    readonly taskId: string | null;
  } | null;
}

interface LineBody {
  readonly enabled: boolean;
  readonly open: number;
  readonly maxOpen: number;
  readonly measures: { readonly filed: number; readonly merged: number };
  readonly patterns: readonly PatternBody[];
}

interface DetailBody {
  readonly pattern: PatternBody;
  readonly corrections: readonly { readonly text: string | null }[];
}

class FakeWork implements WorkPort {
  readonly tasks = new Map<string, CorrectedTask>();
  readonly completed = new Map<string, CompletedTask>();
  readonly notes = new Map<string, PersonNote>();
  readonly filed: FiledMaintenanceTask[] = [];
  readonly filedIds: TaskId[] = [];
  readonly noted: { taskId: string; text: string }[] = [];
  readonly pullRequests = new Map<string, TaskId>();
  readonly handoverNotesOf = new Map<string, string>();
  stationId = StationId.of('none');
  lineId = LineId.of('none');

  async task(taskId: TaskId): Promise<CorrectedTask | null> {
    return this.tasks.get(taskId.value) ?? null;
  }

  async completedTask(taskId: TaskId): Promise<CompletedTask | null> {
    return this.completed.get(taskId.value) ?? null;
  }

  async handBackAwaited(): Promise<AwaitedHandBack | null> {
    return null;
  }

  async taskWithPullRequest(
    _workspaceId: unknown,
    pullRequest: string,
  ): Promise<TaskId | null> {
    return this.pullRequests.get(pullRequest) ?? null;
  }

  async message(taskId: TaskId, position: number): Promise<PersonNote | null> {
    return this.notes.get(`${taskId.value}:${position}`) ?? null;
  }

  readonly said = new Map<string, PersonNote>();

  async saidWith(taskId: TaskId, position: number): Promise<PersonNote | null> {
    return this.said.get(`${taskId.value}:${position}`) ?? null;
  }

  async stopAnswered(): Promise<null> {
    return null;
  }

  async personNoteAt(): Promise<PersonNote | null> {
    return null;
  }

  async taskNames(): Promise<ReadonlyMap<string, string>> {
    return new Map();
  }

  async agentRunBefore(taskId: TaskId) {
    return this.tasks.has(taskId.value)
      ? {
          runId: RunId.of(`run-of-${taskId.value}`),
          lineId: this.lineId,
          stationId: this.stationId,
        }
      : null;
  }

  readonly runs = new Map<string, ProducingRun[]>();

  async producingRuns(taskId: TaskId): Promise<ProducingRun[]> {
    return this.runs.get(taskId.value) ?? [];
  }

  readonly triggers = new Map<string, RunTrigger>();

  async triggersOf(runIds: readonly RunId[]) {
    return new Map<string, RunTrigger>(
      runIds.flatMap((runId) => {
        const trigger = this.triggers.get(runId.value);

        if (trigger) {
          return [[runId.value, trigger] as const];
        }

        const taskId = runId.value.replace(/^review-of-/, '');

        return runId.value.startsWith('review-of-')
          ? [
              [
                runId.value,
                {
                  kind: 'hand-over' as const,
                  runId: RunId.of(`run-of-${taskId}`),
                  stationId: this.stationId,
                },
              ] as const,
            ]
          : [];
      }),
    );
  }

  async handoverNotes(runIds: readonly RunId[]): Promise<HandoverNote[]> {
    return runIds.flatMap((runId) => {
      const text = this.handoverNotesOf.get(runId.value);

      return text === undefined ? [] : [{ runId, position: 3, text, at: AT }];
    });
  }
  async ownWordsAt(): Promise<string | null> {
    return null;
  }

  head: string | null = null;

  async lineReturnsOf(): Promise<ReadonlyMap<string, string | null>> {
    return new Map();
  }

  async lineMovesAfterDoneOf(): Promise<ReadonlyMap<string, string | null>> {
    return new Map();
  }

  async personNotesAfter(): Promise<ReadonlyMap<string, NoteAt>> {
    return new Map();
  }

  async noteStation(): Promise<StationId | null> {
    return null;
  }

  async branchOf(): Promise<null> {
    return null;
  }

  async pushedHead(): Promise<string | null> {
    return this.head;
  }

  async file(task: FiledMaintenanceTask): Promise<TaskId> {
    const id = TaskId.of(randomUUID());
    this.filed.push(task);
    this.filedIds.push(id);
    return id;
  }

  async note(taskId: TaskId, text: string): Promise<void> {
    this.noted.push({ taskId: taskId.value, text });
  }

  readonly merged: MergedPullRequest[] = [];
  readonly mergedAtStations: MergedPullRequest[] = [];

  async tasksMergedAt(
    _stationIds: readonly StationId[],
    since: Date,
  ): Promise<MergedTask[]> {
    return this.mergedAtStations.filter(
      (each) => each.mergedAt.getTime() > since.getTime(),
    );
  }

  async mergedPullRequests(
    taskIds: readonly TaskId[],
  ): Promise<MergedPullRequest[]> {
    return this.merged.filter((each) =>
      taskIds.some((taskId) => taskId.equals(each.taskId)),
    );
  }
}

class FakeLines implements LinesPort {
  maintained: MaintainedLine | null = null;

  async line(lineId: LineId): Promise<MaintainedLine | null> {
    return this.maintained?.id.value === lineId.value ? this.maintained : null;
  }

  async all(): Promise<readonly MaintainedLine[]> {
    return this.maintained ? [this.maintained] : [];
  }

  async countOfTeam(): Promise<number> {
    return this.maintained ? 1 : 0;
  }
}

const ordered = new Set<string>();

// What each session was asked first: asking it again only reads its answer, as an assist session does.
const askedFirst = new Map<string, GroupingRequest>();

let behaviour: 'groups' | 'waits' | 'fails' | 'throws' = 'groups';

// While set, a session answers only after it.
let sessionAnswered: Promise<void> | null = null;

let classifiedAs = 'missing-null-check';

let pushes: readonly PushOnBase[] | null = [];

// While set, a read of commit order waits for it, as one GitHub has not answered yet.
let pushesAnswered: Promise<void> | null = null;

const pushesRead = async (): Promise<readonly RepositoryPushes[]> => {
  await pushesAnswered;
  const repository = Repository.of('acme/api');

  return [
    pushes === null
      ? { kind: 'unknown', repository }
      : { kind: 'read', repository, pushes },
  ];
};

const pushesOnBase: PushesOnBasePort = {
  of: pushesRead,
  onBranch: pushesRead,
};

let classifiedType: 'codebase' | 'station' = 'codebase';

let classifiedConcerns: 'change' | 'pull-request' = 'change';

let alsoClassifiedAs: readonly string[] = [];

let sameMistakes: readonly SameMistake[] = [];

const seenRequests: GroupingRequest[] = [];

const searches: SearchRoute[] = [];

const withdrawals: SearchWithdrawal[] = [];

const routes: RoutesPort = {
  search: async (route) => {
    searches.push(route);
    return { outcome: 'requested' };
  },
  remember: async () => randomUUID(),
  retire: async () => ({ outcome: 'proposed', retirementId: 'upkeep_1' }),
  revert: async () => ({ outcome: 'proposed' }),
  progress: async () => ({ state: 'searching' }),
  withdraw: async (withdrawal) => {
    withdrawals.push(withdrawal);
  },
};

const grouper: CorrectionGrouperPort = {
  group: async (request) => {
    const session = `${request.taskId.value}:${request.round}`;
    const first = askedFirst.get(session) ?? request;
    askedFirst.set(session, first);
    ordered.add(session);
    seenRequests.push(request);
    await sessionAnswered;
    if (behaviour === 'throws') {
      throw new Error('the assist session could not be read');
    }
    if (behaviour === 'fails') {
      return {
        status: 'failed',
        reason: 'run-failed',
        charge: reported({ amount: 0.02, currency: 'USD' }),
      };
    }
    return behaviour === 'waits' ? { status: 'waiting' } : answered(first);
  },
  roundOf: () => null,
};

const answered = (
  request: Parameters<CorrectionGrouperPort['group']>[0],
): Awaited<ReturnType<CorrectionGrouperPort['group']>> => ({
  status: 'grouped',
  classifications: new Map(
    request.corrections.map((each) => {
      // As the briefing asks: after the base moved, only the findings beside the conflict.
      const keys =
        each.outside === 'base-moved'
          ? alsoClassifiedAs
          : [classifiedAs, ...alsoClassifiedAs];

      return [
        each.id,
        keys.length === 0
          ? NOT_A_PATTERN
          : patternClassification(
              keys.map((key) => ({
                key,
                summary: 'Agents forget the null check on optional settings',
                type: classifiedType,
                concerns: classifiedConcerns,
              })),
            ),
      ];
    }),
  ),
  sameMistakes,
  charge: reported({ amount: 0.01, currency: 'USD' }),
});

let app: INestApplication;
let db: DrizzleDatabase;
let team: CreatedTeam;
let work: FakeWork;
let lines: FakeLines;
let recording: RecordCorrections;
let grouping: GroupCorrections;
let corrections: CorrectionRepository;
let readCauses: () => Promise<void>;
let attribute: () => Promise<void>;
let lineId: string;

const gate = () => {
  let open = () => {};
  const opened = new Promise<void>((done) => {
    open = done;
  });

  return { open: () => open(), opened };
};

const aLockIsAwaitedIn = (part: string) =>
  eventually(async () => {
    const { rows } = await db.execute(
      sql`select 1 from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database() and query like ${`%${part}%`}`,
    );

    return rows.length > 0;
  });

const correctedTask = (): TaskId => {
  const id = TaskId.of(randomUUID());
  work.tasks.set(id.value, {
    id,
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    lineId: work.lineId,
    title: 'Read the timeout from settings',
    finishedAt: null,
    pullRequests: [],
  });
  return id;
};

const said = async (
  taskId: TaskId,
  position: number,
  author: string,
  text: string,
  at = AT,
): Promise<void> => {
  work.notes.set(`${taskId.value}:${position}`, {
    position,
    voice: 'person',
    author: UserId.of(author),
    text,
    at,
    movedTo: null,
  });
  await recording.noted(taskId, position, 'message');
};

// Reads first whether the base moved under agent-review feedback just recorded, which its grouping waits for.
let readsCausesFirst = true;

const grouped = async (...tasks: readonly TaskId[]): Promise<void> => {
  if (readsCausesFirst) {
    await readCauses();
  }
  for (const each of tasks) {
    await recording.decided(each);
  }
  for (let pass = 0; pass <= tasks.length; pass += 1) {
    await grouping.processDue();
    await grouping.idle();
  }
};

// Waits out the background worker, which shares the single grouping slot with these passes.
const groupedAll = async (...tasks: readonly TaskId[]): Promise<void> => {
  await grouped(...tasks);
  await eventually(async () => {
    await grouping.processDue();
    await grouping.idle();
    const pending = await db
      .select()
      .from(schema.taskGrouping)
      .where(
        and(
          inArray(
            schema.taskGrouping.taskId,
            tasks.map((each) => each.value),
          ),
          eq(schema.taskGrouping.pending, true),
        ),
      );

    return pending.length === 0;
  });
};

const spendOfTeam = async () => {
  const spend = firstOf(
    await db
      .select()
      .from(schema.groupingSpend)
      .where(eq(schema.groupingSpend.teamId, team.teamId.value)),
  );

  if (!spend) {
    throw new Error('the team has no grouping spend');
  }

  return spend;
};

const sessionOf = (taskId: TaskId): string => `${taskId.value}:1`;

const reservedWaiting = async (taskId: TaskId): Promise<void> => {
  behaviour = 'waits';
  await said(taskId, 1, team.owner.value, 'Null check the host');
  await grouped(taskId);
  expect((await spendOfTeam()).reserved).toContain(sessionOf(taskId));
};

const dueAgain = async (
  taskId: TaskId,
  change: { waitingSince?: Date; jobAttempts?: number } = {},
): Promise<void> => {
  await db
    .update(schema.taskGrouping)
    .set({ ...change, jobDueAt: new Date(Date.now() - 1_000) })
    .where(eq(schema.taskGrouping.taskId, taskId.value));
  await grouping.processDue();
  await grouping.idle();
};

const linePatterns = async (): Promise<LineBody> =>
  bodyOf<LineBody>(
    await served(app)
      .get(
        `/api/teams/${team.teamId.value}/lines/${lineId}/maintenance/patterns`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  );

// A run of the station that ended before then, with the config it used.
const ranBefore = async (at: Date): Promise<void> => {
  const endedAt = new Date(at.getTime() - 60_000);
  const beganAt = new Date(endedAt.getTime() - 60_000);

  await db.insert(schema.runFact).values({
    runId: `run_${randomUUID()}`,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    lineId,
    stationId: work.stationId.value,
    taskId: `task_${randomUUID()}`,
    harness: 'claude-code',
    model: 'claude-sonnet-4-5',
    effort: 'medium',
    repositories: ['acme/api'],
    skills: [],
    fingerprint: 'a'.repeat(64),
    agentFingerprint: 'a'.repeat(64),
    startedAt: beganAt,
    endedAt,
    beganAt,
    queuedMs: 0,
    runningMs: 60_000,
    endedAs: 'completed',
    ending: 'completed',
    resolution: 'other',
    ran: true,
    ranAConfig: false,
    runNumber: 1,
    asked: false,
    usageRecorded: true,
    steps: 10,
    errors: 0,
    changedLines: 0,
    tools: { servers: [], skillsRead: [] },
    dismissals: [],
    memories: {
      briefed: [],
      cut: [],
      read: [],
      recalled: [],
      delivered: [],
      cutThenRead: [],
      used: false,
    },
  });
};

beforeAll(async () => {
  work = new FakeWork();
  lines = new FakeLines();
  app = await openApp((module) =>
    module
      .overrideProvider(WORK)
      .useValue(work)
      .overrideProvider(LINES)
      .useValue(lines)
      .overrideProvider(CORRECTION_GROUPER)
      .useValue(grouper)
      .overrideProvider(ROUTES)
      .useValue(routes)
      .overrideProvider(PUSHES_ON_BASE)
      .useValue(pushesOnBase),
  );
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `maintenance-${randomUUID().slice(0, 8)}`,
  );
  lineId = team.line.id.value;
  const buildId = randomUUID();
  const completed = await db
    .update(schema.station)
    .set({ position: 2 })
    .where(
      and(
        eq(schema.station.lineId, lineId),
        eq(schema.station.kind, 'completed'),
      ),
    )
    .returning({ id: schema.station.id });
  await insertStations(db, {
    id: buildId,
    workspaceId: team.workspaceId.value,
    lineId,
    key: 'build',
    name: 'Build',
    position: 1,
    kind: 'work',
  });
  await projectStations(
    db,
    completed.map((each) => each.id),
  );
  work.lineId = LineId.of(lineId);
  work.stationId = StationId.of(buildId);
  const build = {
    id: work.stationId,
    name: 'Build',
    prompt: null,
    delivers: 'itself' as const,
    deliveryNote: null,
  };
  lines.maintained = {
    id: work.lineId,
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    name: 'Default',
    repositories: ['acme/api'],
    enabled: true,
    files: false,
    searches: false,
    maxOpen: 2,
    searchMaxOpen: 1,
    needsStation: false,
    stationWarning: null,
    stationDelivers: null,
    station: build,
    stations: [build],
    source: null,
  };
  recording = app.get(RecordCorrections);
  grouping = app.get(GroupCorrections);
  corrections = app.get(CORRECTIONS);
  // Only the tests read causes and attribute corrections: the background worker would take a correction off either queue between their steps.
  const reading = app.get(ReadOutsideCauses);
  readCauses = reading.processDue.bind(reading);
  reading.processDue = async () => {};
  const attributing = app.get(AttributeCorrections);
  attribute = attributing.processDue.bind(attributing);
  attributing.processDue = async () => {};
});

afterAll(async () => {
  await app.close();
});

describe('maintenance from corrections', () => {
  it('leaves out what a person outside the workspace said', async () => {
    const taskId = correctedTask();

    await said(taskId, 1, randomUUID(), 'Use the settings helper');
    await said(taskId, 2, team.owner.value, 'Use the settings helper');

    const kept = await corrections.ofTask(taskId);
    expect(kept.map((each) => each.notePosition)).toEqual([2]);
  });

  it('keeps a message that only asks the run to try again out of patterns and the rate (R11-P3-18)', async () => {
    const taskId = correctedTask();

    await said(taskId, 1, team.owner.value, 'The limit has reset; try again.');
    await grouped(taskId);

    const [kept] = await corrections.ofTask(taskId);
    expect(kept).toMatchObject({ outside: 'retry', faultsItsRun: false });
    expect(kept.classification).toEqual({ verdict: 'none' });
  });

  it('keeps a send-back that only asks the run to try again out of patterns and the rate, whichever event Spotlight hears first (R11-P3-18)', async () => {
    const heardFirst = async (first: 'message' | 'send-back') => {
      const taskId = correctedTask();
      const note = {
        position: 1,
        voice: 'person' as const,
        author: team.owner,
        text: 'The limit has reset; try again.',
        at: AT,
        movedTo: null,
      };
      const sendBack = () =>
        recording.actedOn({
          taskId,
          action: 'sent-back',
          by: team.owner,
          at: AT,
          notePosition: note.position,
        });
      work.said.set(`${taskId.value}:${note.position}`, note);

      if (first === 'send-back') {
        await sendBack();
      }
      await said(taskId, note.position, team.owner.value, note.text);
      if (first === 'message') {
        await sendBack();
      }

      return (await corrections.ofTask(taskId)).map((each) => [
        each.source,
        each.outside,
        each.faultsItsRun,
        each.classification,
      ]);
    };
    const oneRetry = [['sent-back', 'retry', false, { verdict: 'none' }]];

    expect(await heardFirst('message')).toEqual(oneRetry);
    expect(await heardFirst('send-back')).toEqual(oneRetry);
  });

  it('pairs a review comment with the agent push after it, so a history check can check it', async () => {
    const taskId = correctedTask();
    const pullRequest = `https://github.com/acme/api/pull/${randomUUID().slice(0, 4)}`;
    work.pullRequests.set(pullRequest, taskId);
    const pushed = (head: string, at = new Date()) =>
      recording.agentPushed({
        workspaceId: team.workspaceId,
        pullRequest,
        repository: 'acme/api',
        head,
        at,
      });

    work.head = 'fed9876';
    await recording.commented({
      workspaceId: team.workspaceId,
      pullRequest,
      repository: 'acme/api',
      commentId: 4100,
      body: 'Read the timeout from the settings helper',
      path: 'src/timeout.ts',
      lines: { start: 3, end: 4 },
      outside: false,
      reviewedHead: 'abc1234',
      at: AT,
    });
    const waiting = firstOf(await corrections.ofTask(taskId));
    expect(waiting?.uncheckable).toBe('awaiting-agent-push');

    await expect(pushed('cde3456')).rejects.toThrow(AgentPushNotKeptError);
    await pushed('cde3456', AT);
    expect(firstOf(await corrections.ofTask(taskId))?.pair).toBeNull();

    work.head = 'bcd2345';
    await pushed('bcd2345');
    work.head = null;

    const paired = firstOf(await corrections.ofTask(taskId));
    expect(paired?.pair).toMatchObject({
      before: 'abc1234',
      after: 'bcd2345',
    });
    expect(paired?.reviewedHead).toBeNull();
    expect(paired?.uncheckable).toBeNull();
  });

  it('surfaces a repeated correction, files it as a task and follows it through', async () => {
    const first = correctedTask();
    const second = correctedTask();
    await said(first, 1, team.owner.value, 'Check the timeout for null first');
    await said(first, 2, team.owner.value, 'The retries can be null too');
    await said(second, 1, team.owner.value, 'Null check the optional port');

    await grouped(first, second);

    const surfaced = (await linePatterns()).patterns.find(
      (each) => each.state === 'surfaced',
    );
    expect(surfaced).toMatchObject({ seen: 3, tasks: 2 });
    if (!surfaced) {
      throw new Error('the pattern did not surface');
    }
    const notice = await eventually(async () =>
      (
        await db
          .select()
          .from(schema.notice)
          .where(
            and(
              eq(schema.notice.teamId, team.teamId.value),
              eq(schema.notice.form, 'pattern'),
              isNull(schema.notice.resolvedAt),
            ),
          )
      ).find(Boolean),
    );
    expect(notice.link).toBe(`insights?tab=patterns&pattern=${surfaced.id}`);

    const searched = async (search: string) =>
      bodyOf<{ id: string; lineId: string; summary: string }[]>(
        await served(app)
          .get(
            `/api/teams/${team.teamId.value}/maintenance/patterns?search=${encodeURIComponent(search)}`,
          )
          .set(TEST_USER_HEADER, team.owner.value)
          .expect(200),
      );
    expect(await searched('NULL check settings')).toEqual([
      {
        id: surfaced.id,
        lineId: work.lineId.value,
        summary: 'Agents forget the null check on optional settings',
        state: 'surfaced',
      },
    ]);
    expect(await searched('null deploy')).toEqual([]);

    const filed = bodyOf<DetailBody>(
      await served(app)
        .post(
          `/api/teams/${team.teamId.value}/maintenance/patterns/${surfaced.id}/file`,
        )
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    );
    const fixTask = itemAt(work.filedIds, work.filedIds.length - 1);
    expect(filed.pattern.state).toBe('filed');
    expect(filed.pattern.route?.taskId).toBe(fixTask?.value);
    expect(itemAt(work.filed, work.filed.length - 1)?.description).toContain(
      'Check the timeout for null first',
    );
    expect(itemAt(work.filed, work.filed.length - 1)?.description).toContain(
      'on task “Read the timeout from settings”',
    );
    expect(itemAt(work.filed, work.filed.length - 1)?.agentCommands).toEqual([
      'maintenance check',
    ]);
    expect((await linePatterns()).open).toBe(1);
    await eventually(async () =>
      (
        await db
          .select()
          .from(schema.notice)
          .where(
            and(
              eq(schema.notice.id, notice.id),
              isNotNull(schema.notice.resolvedAt),
            ),
          )
      ).find(Boolean),
    );

    if (!fixTask) {
      throw new Error('no maintenance task was filed');
    }
    work.pullRequests.set(PULL_REQUEST, fixTask);
    work.pullRequests.set(OTHER_PULL_REQUEST, fixTask);
    work.tasks.set(fixTask.value, {
      id: fixTask,
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      lineId: work.lineId,
      title: 'Stop a repeated correction',
      finishedAt: null,
      pullRequests: [
        { url: PULL_REQUEST, merged: false, closed: false },
        { url: OTHER_PULL_REQUEST, merged: false, closed: false },
      ],
    });
    await app.get(FollowThrough).closed({
      workspaceId: team.workspaceId,
      pullRequest: PULL_REQUEST,
      merged: true,
      closedAt: null,
      recordedAt: new Date(),
    });
    expect(
      (await linePatterns()).patterns.find((each) => each.id === surfaced.id)
        ?.state,
    ).toBe('filed');
    work.tasks.set(fixTask.value, {
      ...(work.tasks.get(fixTask.value) ?? never()),
      pullRequests: [
        { url: PULL_REQUEST, merged: true, closed: true },
        { url: OTHER_PULL_REQUEST, merged: false, closed: false },
      ],
    });
    await app.get(FollowThrough).closed({
      workspaceId: team.workspaceId,
      pullRequest: OTHER_PULL_REQUEST,
      merged: false,
      closedAt: null,
      recordedAt: new Date(),
    });
    const fixing = (await linePatterns()).patterns.find(
      (each) => each.id === surfaced.id,
    );
    expect(fixing?.state).toBe('fixing');
    expect((await linePatterns()).measures).toMatchObject({
      filed: 1,
      merged: 1,
    });

    const again = correctedTask();
    await said(
      again,
      1,
      team.owner.value,
      'Still no null check here',
      new Date(),
    );
    await grouped(again);

    const reopened = (await linePatterns()).patterns.find(
      (each) => each.id === surfaced.id,
    );
    expect(reopened?.state).toBe('surfaced');
    await eventually(async () =>
      work.noted.find((each) => each.taskId === fixTask.value),
    );
  });

  it('follows a fix made without a pull request once its task completed, and frees its slot', async () => {
    classifiedAs = 'relative-bundle-path';
    try {
      const first = correctedTask();
      const second = correctedTask();
      await said(first, 1, team.owner.value, 'Name the bundle path in full');
      await said(second, 1, team.owner.value, 'The bundle path is relative');
      await grouped(first, second);
      const watched = (await linePatterns()).patterns.find(
        (each) => each.key === 'relative-bundle-path',
      );
      if (!watched) {
        throw new Error('the pattern is not watched');
      }
      const open = (await linePatterns()).open;
      await served(app)
        .post(
          `/api/teams/${team.teamId.value}/maintenance/patterns/${watched.id}/file`,
        )
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200);
      const fixTask =
        itemAt(work.filedIds, work.filedIds.length - 1) ?? never();
      expect((await linePatterns()).open).toBe(open + 1);

      const appliedAt = new Date(Date.now() - 30_000);
      // The sweep may read the config of the fix at any moment. With no run from before the fix to compare with, it stops checking and lets go of when the fix was applied.
      await ranBefore(appliedAt);
      await db.insert(schema.appliedCommit).values({
        lineId,
        lineVersion: 2,
        stationId: work.stationId.value,
        workspaceId: team.workspaceId.value,
        teamId: team.teamId.value,
        repository: 'acme/config',
        sha: 'c0ffee',
        appliedAt,
      });
      await app.get(FollowThrough).taskCompleted(fixTask);
      expect(
        (await linePatterns()).patterns.find((each) => each.id === watched.id)
          ?.state,
      ).toBe('filed');

      work.completed.set(fixTask.value, {
        openedAt: new Date(Date.now() - 60_000),
        completedAt: new Date(),
        pullRequests: [],
      });
      await app.get(FollowThrough).taskCompleted(fixTask);

      const line = await linePatterns();
      expect(line.patterns.find((each) => each.id === watched.id)?.state).toBe(
        'fixing',
      );
      expect(line.open).toBe(open);
      expect(
        await db
          .select({
            fixingSince: schema.pattern.fixingSince,
            configFixMergedAt: schema.pattern.configFixMergedAt,
            configFixFiles: schema.pattern.configFixFiles,
          })
          .from(schema.pattern)
          .where(eq(schema.pattern.id, watched.id)),
      ).toEqual([
        {
          fixingSince: expect.any(Date) as unknown,
          configFixMergedAt: appliedAt,
          configFixFiles: null,
        },
      ]);
    } finally {
      classifiedAs = 'missing-null-check';
    }
  });

  it('refuses to file a pattern for someone outside the team', async () => {
    const { patterns } = await linePatterns();

    await served(app)
      .post(
        `/api/teams/${team.teamId.value}/maintenance/patterns/${patterns[0]?.id}/file`,
      )
      .set(TEST_USER_HEADER, randomUUID())
      .expect(404);
  });

  it('lists a watched pattern with its count towards surfacing, and files it now when a person asks', async () => {
    classifiedAs = 'missing-retry-limit';
    try {
      const first = correctedTask();
      const second = correctedTask();
      await said(first, 1, team.owner.value, 'Cap the retries');
      await said(second, 1, team.owner.value, 'Retry at most three times');
      await grouped(first, second);

      const watched = (await linePatterns()).patterns.find(
        (each) => each.key === 'missing-retry-limit',
      );
      expect(watched).toMatchObject({
        state: 'watching',
        recentSeen: 2,
        recentTasks: 2,
        threshold: { seen: 3, tasks: 2, withinDays: 14 },
      });
      if (!watched) {
        throw new Error('the pattern is not watched');
      }
      const path = `/api/teams/${team.teamId.value}/maintenance/patterns/${watched.id}`;
      expect(
        bodyOf<{ filingBlock: string | null }>(
          await served(app)
            .get(path)
            .set(TEST_USER_HEADER, team.owner.value)
            .expect(200),
        ).filingBlock,
      ).toBeNull();

      const filed = bodyOf<DetailBody>(
        await served(app)
          .post(`${path}/file`)
          .set(TEST_USER_HEADER, team.owner.value)
          .expect(200),
      );
      expect(filed.pattern.state).toBe('filed');
      expect(itemAt(work.filed, work.filed.length - 1)?.description).toContain(
        'Retry at most three times',
      );
    } finally {
      classifiedAs = 'missing-null-check';
    }
  });

  it('says a watched pattern was possibly addressed once its task merged and 3 more tasks merged without the mistake, and warns in its draft', async () => {
    classifiedAs = 'slow-migration-tests-time-out-under-load';
    try {
      const corrected = correctedTask();
      await said(corrected, 1, team.owner.value, 'Migration tests time out');
      await grouped(corrected);

      const watched = (await linePatterns()).patterns.find(
        (each) => each.key === 'slow-migration-tests-time-out-under-load',
      );
      if (!watched) {
        throw new Error('the pattern is not watched');
      }
      const path = `/api/teams/${team.teamId.value}/maintenance/patterns/${watched.id}`;
      const read = async () =>
        bodyOf<{ pattern: { addressed: unknown } }>(
          await served(app)
            .get(path)
            .set(TEST_USER_HEADER, team.owner.value)
            .expect(200),
        ).pattern.addressed;
      const mergedAt = (minutes: number) =>
        new Date(AT.getTime() + minutes * 60_000);

      work.merged.push({
        taskId: corrected,
        url: 'https://github.com/acme/api/pull/135',
        mergedAt: mergedAt(1),
      });
      for (const minutes of [2, 3]) {
        work.mergedAtStations.push({
          taskId: TaskId.of(randomUUID()),
          url: `https://github.com/acme/api/pull/${200 + minutes}`,
          mergedAt: mergedAt(minutes),
        });
      }

      expect(await read()).toBeNull();

      work.mergedAtStations.push({
        taskId: TaskId.of(randomUUID()),
        url: 'https://github.com/acme/api/pull/204',
        mergedAt: mergedAt(4),
      });
      const addressed = {
        corrections: 1,
        pullRequest: 'https://github.com/acme/api/pull/135',
        tasksSince: 3,
      };

      expect(await read()).toEqual(addressed);
      const draft = bodyOf<{ addressed: unknown; description: string }>(
        await served(app)
          .get(`${path}/task-draft`)
          .set(TEST_USER_HEADER, team.owner.value)
          .expect(200),
      );
      expect(draft.addressed).toEqual(addressed);
      expect(draft.description).toContain('## Addressed before');
    } finally {
      classifiedAs = 'missing-null-check';
      work.merged.length = 0;
      work.mergedAtStations.length = 0;
    }
  });

  it('forgets a deleted task in its patterns and removes a pattern left with no corrections', async () => {
    const only = correctedTask();
    await said(only, 1, team.owner.value, 'Close the file handle');
    await said(only, 2, team.owner.value, 'Close the socket too');
    classifiedAs = 'unclosed-handle';
    await grouped(only);
    classifiedAs = 'missing-null-check';
    const before = (await linePatterns()).patterns.map((each) => each.id);
    const onlyPattern = (
      await db
        .select()
        .from(schema.patternMember)
        .where(eq(schema.patternMember.taskId, only.value))
    ).map((each) => each.patternId);
    expect(onlyPattern).toHaveLength(2);

    await app.get(EraseMaintenance).taskDeleted(only);

    expect(
      await db
        .select()
        .from(schema.patternMember)
        .where(eq(schema.patternMember.taskId, only.value)),
    ).toEqual([]);
    const after = (await linePatterns()).patterns.map((each) => each.id);
    expect(after).toEqual(before.filter((id) => !onlyPattern.includes(id)));
    expect(
      await db
        .select()
        .from(schema.pattern)
        .where(inArray(schema.pattern.id, onlyPattern)),
    ).toEqual([]);
  });

  it('sorts a correction that came while the session about the others ran, in a session of its own', async () => {
    const taskId = correctedTask();
    await reservedWaiting(taskId);
    await said(taskId, 2, team.owner.value, 'Null check the port too');
    behaviour = 'groups';
    const before = await spendOfTeam();

    await dueAgain(taskId);
    await eventually(async () => {
      await grouping.processDue();
      await grouping.idle();
      const found = await corrections.ofTask(taskId);

      return found.every((each) => each.classified);
    });

    const found = await corrections.ofTask(taskId);
    expect(found.map((each) => each.classification?.verdict)).toEqual([
      'pattern',
      'pattern',
    ]);
    const after = await spendOfTeam();
    expect(after.reserved).not.toContain(sessionOf(taskId));
    expect(after.reserved).toHaveLength(before.reserved.length - 1);
    expect(after.sessions).toBe(before.sessions + 2);
  });

  it('pays once for a task that finished without a pull request, though two servers hear it and it finishes again', async () => {
    const taskId = correctedTask();
    const task = work.tasks.get(taskId.value);

    if (!task) {
      throw new Error('the task is gone');
    }

    await said(taskId, 1, team.owner.value, 'Null check the user');
    work.tasks.set(taskId.value, {
      ...task,
      finishedAt: new Date(AT.getTime() + 60_000),
    });

    // The first server is done only once the second one waits for it.
    let heard = false;
    const isSecondWaiting = gate();
    const first = app
      .get<TransactionPort>(TRANSACTION)
      .inTransaction(async () => {
        await recording.finished(taskId);
        heard = true;
        await isSecondWaiting.opened;
      });
    await eventually(async () => heard);
    const second = recording.finished(taskId);

    try {
      await aLockIsAwaitedIn('pg_advisory_xact_lock');
    } finally {
      isSecondWaiting.open();
      await Promise.all([first, second]);
    }

    const groupingOfTask = async () =>
      firstOf(
        await db
          .select()
          .from(schema.taskGrouping)
          .where(eq(schema.taskGrouping.taskId, taskId.value)),
      );
    await eventually(async () => {
      await grouping.processDue();
      await grouping.idle();

      return (await groupingOfTask())?.pending === false;
    });
    await said(taskId, 2, team.owner.value, 'Null check the port too');
    await recording.finished(taskId);
    await grouping.processDue();
    await grouping.idle();

    expect(await groupingOfTask()).toMatchObject({
      round: 1,
      decided: false,
      pending: false,
    });
    expect(
      seenRequests.filter((each) => each.taskId.equals(taskId)),
    ).toHaveLength(1);
    expect(
      (await corrections.ofTask(taskId)).map((each) => each.classified),
    ).toEqual([true, false]);

    // As a server from before this rule would, which does not know the column.
    await expect(
      db
        .update(schema.taskGrouping)
        .set({ round: 2, pending: true })
        .where(eq(schema.taskGrouping.taskId, taskId.value)),
    ).rejects.toMatchObject({
      cause: { constraint: 'task_grouping_one_round_until_decided' },
    });
  });

  // The transaction of the one is held open on its connection while that of the other runs on a second.
  describe.each(['is recorded', 'ends the round'] as const)(
    'when a correction comes while the round ends, and what is done first %s',
    (first) => {
      it('is not lost', async () => {
        const taskId = correctedTask();
        const answers = gate();
        const commits = gate();
        const groupings = app.get<TaskGroupingRepository>(TASK_GROUPINGS);
        const save = groupings.save.bind(groupings);
        let isEnding = false;
        const saving = vi
          .spyOn(groupings, 'save')
          .mockImplementation(async (each) => {
            if (
              first === 'ends the round' &&
              each.taskId.equals(taskId) &&
              !each.pending
            ) {
              isEnding = true;
              await commits.opened;
            }
            await save(each);
          });
        const records = () =>
          said(taskId, 2, team.owner.value, 'Null check the port too');

        try {
          await said(taskId, 1, team.owner.value, 'Null check the user');
          sessionAnswered = answers.opened;
          await recording.decided(taskId);
          await eventually(async () => {
            await grouping.processDue();

            return askedFirst.has(sessionOf(taskId));
          });

          if (first === 'is recorded') {
            let isRecorded = false;
            const recorded = app
              .get<TransactionPort>(TRANSACTION)
              .inTransaction(async () => {
                await records();
                isRecorded = true;
                await commits.opened;
              });
            await eventually(async () => isRecorded);
            answers.open();
            const ended = grouping.idle();
            await Promise.race([ended, aLockIsAwaitedIn('task_grouping')]);
            commits.open();
            await Promise.all([recorded, ended]);
          } else {
            answers.open();
            await eventually(async () => isEnding);
            const recorded = records();
            await Promise.race([recorded, aLockIsAwaitedIn('task_grouping')]);
            commits.open();
            await Promise.all([recorded, grouping.idle()]);
          }
        } finally {
          sessionAnswered = null;
          answers.open();
          commits.open();
          saving.mockRestore();
        }

        await eventually(async () => {
          await grouping.processDue();
          await grouping.idle();

          return (await corrections.ofTask(taskId)).every(
            (each) => each.classified,
          );
        });

        expect(
          (await corrections.ofTask(taskId)).map(
            (each) => each.classification?.verdict,
          ),
        ).toEqual(['pattern', 'pattern']);
      });
    },
  );

  it('makes whoever locks a line wait for the pattern that another adds, also when a third adds one meanwhile', async () => {
    const patterns = app.get<PatternRepository>(PATTERNS);
    const transaction = app.get<TransactionPort>(TRANSACTION);
    const line = LineId.of(randomUUID());
    const patternOf = (key: string) =>
      Pattern.ofCorrection({
        id: PatternId.of(randomUUID()),
        workspaceId: team.workspaceId,
        teamId: team.teamId,
        lineId: line,
        key,
        summary: 'Null checks are missing',
        type: 'codebase',
        member: {
          correctionId: CorrectionId.of(randomUUID()),
          taskId: TaskId.of(randomUUID()),
          stationId: StationId.of(randomUUID()),
          at: new Date(),
          by: 'person',
          revert: false,
        },
        surfaces: true,
      });
    const commits = gate();
    let isAdded = false;
    const first = transaction.inTransaction(async () => {
      expect(await patterns.ofLineLocked(line)).toEqual([]);
      await patterns.add(patternOf('null-checks'));
      isAdded = true;
      await commits.opened;
    });

    try {
      await Promise.race([first, eventually(async () => isAdded)]);
      // As the usage detectors do, without the lock.
      await patterns.add(patternOf('found-meanwhile'));
      const second = transaction.inTransaction(() =>
        patterns.ofLineLocked(line),
      );
      await Promise.race([second, aLockIsAwaitedIn('pg_advisory_xact_lock')]);
      commits.open();

      expect((await second).map((each) => each.key).sort()).toEqual([
        'found-meanwhile',
        'null-checks',
      ]);
    } finally {
      commits.open();
      await first;
      await app.get(EraseMaintenance).lineDeleted(line);
    }
  });

  it('does not lose a correction recorded while its task is decided for the first time', async () => {
    const taskId = correctedTask();
    const commits = gate();
    let isRecorded = false;
    const recorded = app
      .get<TransactionPort>(TRANSACTION)
      .inTransaction(async () => {
        await said(taskId, 1, team.owner.value, 'Null check the user');
        isRecorded = true;
        await commits.opened;
      });

    try {
      await eventually(async () => isRecorded);
      const decided = groupedAll(taskId);
      await Promise.race([decided, aLockIsAwaitedIn('pg_advisory_xact_lock')]);
      commits.open();
      await Promise.all([recorded, decided]);
    } finally {
      commits.open();
    }

    await eventually(async () => {
      await grouping.processDue();
      await grouping.idle();

      return (await corrections.ofTask(taskId)).every(
        (each) => each.classified,
      );
    });
    expect(
      (await corrections.ofTask(taskId)).map(
        (each) => each.classification?.verdict,
      ),
    ).toEqual(['pattern']);
  });

  it('erases a task while the patterns it is in are being changed, in whatever order it reads them', async () => {
    const taskId = correctedTask();
    await said(taskId, 1, team.owner.value, 'Close the queue');
    alsoClassifiedAs = ['unclosed-queue'];
    await groupedAll(taskId);
    alsoClassifiedAs = [];
    const patterns = app.get<PatternRepository>(PATTERNS);
    const found = await patterns.withTask(taskId);
    const [low, high] = found
      .map((each) => each.id)
      .sort((a, b) => (a.value < b.value ? -1 : 1));

    expect(found).toHaveLength(2);

    const withTask = patterns.withTask.bind(patterns);
    const reading = vi
      .spyOn(patterns, 'withTask')
      .mockImplementation(async (id) =>
        (await withTask(id)).sort((a, b) => (a.id.value < b.id.value ? 1 : -1)),
      );
    const waits = gate();
    let isLocked = false;
    // As a sorting does, which locks the patterns of the line by their ids.
    const sorting = app
      .get<TransactionPort>(TRANSACTION)
      .inTransaction(async () => {
        await patterns.lock([low]);
        isLocked = true;
        await waits.opened;
        await patterns.lock([high]);
      });

    try {
      await eventually(async () => isLocked);
      const erased = app.get(EraseMaintenance).taskDeleted(taskId);
      await Promise.race([erased, aLockIsAwaitedIn('"pattern"')]);
      waits.open();
      await Promise.all([sorting, erased]);
    } finally {
      waits.open();
      reading.mockRestore();
    }

    expect(await patterns.withTask(taskId)).toEqual([]);
  });

  it('follows the fix of two patterns filed together while both are being changed, in whatever order it reads them', async () => {
    const first = correctedTask();
    const second = correctedTask();
    alsoClassifiedAs = ['unclosed-queue'];
    await said(first, 1, team.owner.value, 'Close the queue');
    await said(first, 2, team.owner.value, 'Close the other queue');
    await said(second, 1, team.owner.value, 'This queue stays open');
    await groupedAll(first, second);
    alsoClassifiedAs = [];
    const patterns = app.get<PatternRepository>(PATTERNS);
    const fixTask = correctedTask();

    for (const each of await patterns.withTask(first)) {
      await patterns.save(
        each.filed({ kind: 'task', taskId: fixTask }, new Date()),
      );
    }
    const [low, high] = (await patterns.allFixedIn(fixTask))
      .map((each) => each.id)
      .sort((a, b) => (a.value < b.value ? -1 : 1));
    const allFixedIn = patterns.allFixedIn.bind(patterns);
    const reading = vi
      .spyOn(patterns, 'allFixedIn')
      .mockImplementation(async (id) =>
        (await allFixedIn(id)).sort((a, b) =>
          a.id.value < b.id.value ? 1 : -1,
        ),
      );
    const added = CorrectionId.of(randomUUID());
    const waits = gate();
    let isLocked = false;
    // As a sorting does, which locks the patterns of the line by their ids.
    const sorting = app
      .get<TransactionPort>(TRANSACTION)
      .inTransaction(async () => {
        await patterns.lock([low]);
        isLocked = true;
        await waits.opened;
        await patterns.lock([high]);
        const sorted = present(await patterns.find(low));
        await patterns.save(
          sorted.joined(
            {
              ...present(sorted.members[0]),
              correctionId: added,
              at: new Date(),
            },
            true,
          ),
        );
      });

    try {
      await eventually(async () => isLocked);
      const followed = app
        .get(FollowThrough)
        .handedBack({ taskId: fixTask, suggest: 'done', note: null });
      await Promise.race([followed, aLockIsAwaitedIn('"pattern"')]);
      waits.open();
      await Promise.all([sorting, followed]);
    } finally {
      waits.open();
      reading.mockRestore();
    }

    expect(
      (await patterns.allFixedIn(fixTask)).map((each) => each.state),
    ).toEqual(['fixing', 'fixing']);
    expect((await patterns.find(low))?.has(added)).toBe(true);
  });

  it('settles a failed session at the cost it reported', async () => {
    const taskId = correctedTask();
    const before = await spendOfTeam();
    behaviour = 'fails';

    await said(taskId, 1, team.owner.value, 'Null check the user');
    await grouped(taskId);
    behaviour = 'groups';

    const after = await spendOfTeam();
    expect(after.reserved).not.toContain(sessionOf(taskId));
    expect(after.spentUsd - before.spentUsd).toBeCloseTo(0.02, 9);
    expect(after.estimated).toBe(before.estimated);
    expect(after.unpriced).toBe(before.unpriced);
  });

  it('settles a session that waited too long at the estimate', async () => {
    const taskId = correctedTask();
    await reservedWaiting(taskId);
    const before = await spendOfTeam();

    await dueAgain(taskId, {
      waitingSince: new Date(Date.now() - MAX_WAIT_MS - 60_000),
    });
    behaviour = 'groups';

    const after = await spendOfTeam();
    expect(after.reserved).not.toContain(sessionOf(taskId));
    expect(after.estimated).toBe(before.estimated + 1);
    expect(after.spentUsd - before.spentUsd).toBeCloseTo(
      ESTIMATED_SESSION_USD,
      9,
    );
  });

  it('settles the session of a dead-lettered grouping at the estimate', async () => {
    const taskId = correctedTask();
    await reservedWaiting(taskId);
    const before = await spendOfTeam();

    await dueAgain(taskId, { jobAttempts: MAX_JOB_ATTEMPTS });
    behaviour = 'groups';

    const after = await spendOfTeam();
    expect(after.reserved).not.toContain(sessionOf(taskId));
    expect(after.estimated).toBe(before.estimated + 1);
  });

  it('settles the session of a grouping that ran out of retries at the estimate', async () => {
    const taskId = correctedTask();
    await reservedWaiting(taskId);
    const before = await spendOfTeam();
    behaviour = 'throws';

    for (let attempt = 0; attempt <= MAX_JOB_ATTEMPTS; attempt += 1) {
      await dueAgain(taskId);
    }
    behaviour = 'groups';

    const stopped = firstOf(
      await db
        .select()
        .from(schema.taskGrouping)
        .where(eq(schema.taskGrouping.taskId, taskId.value)),
    );
    expect(stopped?.pending).toBe(false);
    const after = await spendOfTeam();
    expect(after.reserved).not.toContain(sessionOf(taskId));
    expect(after.estimated).toBe(before.estimated + 1);
  });

  it('settles the session of a deleted task at the estimate', async () => {
    const taskId = correctedTask();
    await reservedWaiting(taskId);
    behaviour = 'groups';
    const before = await spendOfTeam();

    await app.get(EraseMaintenance).taskDeleted(taskId);

    const after = await spendOfTeam();
    expect(after.reserved).not.toContain(sessionOf(taskId));
    expect(after.estimated).toBe(before.estimated + 1);
  });

  it('asks for one station search when two people file the same pattern at once', async () => {
    classifiedAs = 'skips-the-station-checklist';
    classifiedType = 'station';
    const first = correctedTask();
    const second = correctedTask();
    await said(first, 1, team.owner.value, 'Run the checklist first');
    await said(first, 2, team.owner.value, 'The checklist again');
    await said(second, 1, team.owner.value, 'You skipped the checklist');
    await grouped(first, second);
    classifiedAs = 'missing-null-check';
    classifiedType = 'codebase';
    const pattern = (await linePatterns()).patterns.find(
      (each) => each.state === 'surfaced' && each.seen === 3,
    );
    if (!pattern) {
      throw new Error('the station pattern did not surface');
    }
    searches.length = 0;
    const filing = app.get(PatternFiling);
    const id = PatternId.of(pattern.id);

    const filed = await Promise.allSettled([
      filing.file(id, team.owner),
      filing.file(id, team.owner),
    ]);

    expect(filed.map((each) => each.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(searches).toHaveLength(1);
  });

  it('moves review feedback recorded at the reviewing station to the station that wrote the code, and leaves the search there (R8-22)', async () => {
    const implementation = StationId.of(randomUUID());
    const maintained = lines.maintained;
    if (!maintained) {
      throw new Error('the line is not maintained');
    }
    lines.maintained = {
      ...maintained,
      stations: [
        {
          id: implementation,
          name: 'Implementation',
          prompt: null,
          delivers: 'itself' as const,
          deliveryNote: null,
        },
        ...maintained.stations,
      ],
    };
    classifiedAs = 'changelog-entry-added-per-pr';
    classifiedType = 'station';
    const reviewed = (taskId: TaskId, commentId: number, at = AT) => {
      const pullRequest = `https://github.com/acme/api/pull/${commentId}`;
      work.pullRequests.set(pullRequest, taskId);
      return recording.commented({
        workspaceId: team.workspaceId,
        pullRequest,
        repository: 'acme/api',
        commentId,
        body: 'No CHANGELOG entry per pull request',
        path: 'CHANGELOG.md',
        lines: { start: 3, end: 3 },
        outside: false,
        reviewedHead: null,
        at,
      });
    };
    const built = (taskId: TaskId) =>
      work.runs.set(taskId.value, [
        {
          runId: RunId.of(`build-of-${taskId.value}`),
          lineId: work.lineId,
          stationId: implementation,
          orderedAt: new Date(AT.getTime() - 60_000),
          heads: [{ folder: 'api', started: 'aaa1111', ended: 'bbb2222' }],
          changed: ['api/CHANGELOG.md'],
          pullRequestWrites: [],
        },
      ]);
    const first = correctedTask();
    const second = correctedTask();
    await reviewed(first, 7101);
    await reviewed(first, 7102);
    await reviewed(second, 7103);
    await grouped(first, second);
    classifiedAs = 'missing-null-check';
    classifiedType = 'codebase';
    const listed = (await linePatterns()).patterns.find(
      (each) => each.key === 'changelog-entry-added-per-pr',
    );
    if (!listed) {
      throw new Error('the changelog pattern did not surface');
    }
    const id = PatternId.of(listed.id);
    await app.get(PatternFiling).file(id, team.owner);
    const searched = await app.get<PatternRepository>(PATTERNS).find(id);
    expect([searched?.state, searched?.searchedStation]).toEqual([
      'fixing',
      work.stationId,
    ]);

    const recorded = await corrections.ofTasks([first, second]);
    await db
      .insert(schema.unattributedCorrection)
      .values(recorded.map((each) => ({ correctionId: each.id.value })));
    built(first);
    built(second);
    withdrawals.length = 0;
    // Two passes at once, as the workers of two servers may run them.
    await Promise.allSettled([attribute(), attribute()]);

    expect(
      (await corrections.ofTasks([first, second]))
        .map((each) => [each.runId.value, each.stationId] as const)
        .sort(([a], [b]) => a.localeCompare(b)),
    ).toEqual(
      [
        [`build-of-${first.value}`, implementation],
        [`build-of-${first.value}`, implementation],
        [`build-of-${second.value}`, implementation],
      ].sort(([a], [b]) => String(a).localeCompare(String(b))),
    );
    const moved = await app.get<PatternRepository>(PATTERNS).find(id);
    expect(moved?.state).toBe('surfaced');
    expect(moved?.searchedStation).toEqual(implementation);
    expect(moved?.searchEnd?.reason).toBe(
      'Its corrections are about work done at Implementation, not at Build, where it was searched.',
    );
    await eventually(async () =>
      withdrawals.some(
        (each) =>
          each.stationId.equals(work.stationId) &&
          each.patternIds.some((patternId) => patternId.equals(id)),
      ),
    );
    expect(
      await db
        .select()
        .from(schema.unattributedCorrection)
        .where(
          inArray(
            schema.unattributedCorrection.correctionId,
            recorded.map((each) => each.id.value),
          ),
        ),
    ).toEqual([]);

    const searchEnded = and(
      eq(schema.notice.teamId, team.teamId.value),
      like(schema.notice.subject, `%${id.value}% search ended %`),
      isNull(schema.notice.resolvedAt),
    );
    await eventually(
      async () =>
        (await db.select().from(schema.notice).where(searchEnded)).length === 1,
    );
    await db
      .update(schema.notice)
      .set({ resolvedAt: new Date() })
      .where(searchEnded);

    const third = correctedTask();
    built(third);
    await reviewed(third, 7104);
    expect(
      (await corrections.ofTask(third)).map((each) => each.stationId),
    ).toEqual([implementation]);
    lines.maintained = maintained;
  });

  it('gives a person’s send-back from a review station to the station that made the work, where its pattern forms (DOP-70)', async () => {
    const implementation = StationId.of(randomUUID());
    const maintained = lines.maintained ?? never();
    lines.maintained = {
      ...maintained,
      stations: [
        {
          id: implementation,
          name: 'Implementation',
          prompt: null,
          delivers: 'itself' as const,
          deliveryNote: null,
        },
        ...maintained.stations,
      ],
    };
    classifiedAs = 'docs-not-updated-with-api-change';
    classifiedType = 'station';
    const reason = 'RUNBOOK still describes the old endpoint, update it';
    const built = (taskId: TaskId) =>
      work.runs.set(taskId.value, [
        {
          runId: RunId.of(`build-of-${taskId.value}`),
          lineId: work.lineId,
          stationId: implementation,
          orderedAt: new Date(AT.getTime() - 60_000),
          heads: [],
          changed: [],
          pullRequestWrites: [],
        },
      ]);
    const sentBack = async (
      taskId: TaskId,
      position: number,
      movedTo: StationId | null,
    ) => {
      const note = {
        position,
        voice: 'person' as const,
        author: team.owner,
        text: reason,
        at: AT,
        movedTo,
      };
      work.said.set(`${taskId.value}:${position}`, note);
      if (!movedTo) {
        work.notes.set(`${taskId.value}:${position}`, note);
        await recording.noted(taskId, position, 'message');
      }
      await recording.actedOn({
        taskId,
        action: 'sent-back',
        by: team.owner,
        at: AT,
        notePosition: position,
      });
    };
    const first = correctedTask();
    const second = correctedTask();
    const relayed = correctedTask();
    [first, second, relayed].forEach(built);

    try {
      await sentBack(first, 1, implementation);
      await sentBack(first, 2, implementation);
      await sentBack(second, 1, implementation);
      await sentBack(relayed, 1, null);
      await grouped(first, second, relayed);
    } finally {
      classifiedAs = 'missing-null-check';
      classifiedType = 'codebase';
    }

    const placed = async (...tasks: readonly TaskId[]) =>
      (await corrections.ofTasks(tasks))
        .map((each) => [each.runId.value, each.stationId.value])
        .sort((a, b) => a.join().localeCompare(b.join()));
    expect(await placed(first, second)).toEqual(
      [
        [`build-of-${first.value}`, implementation.value],
        [`build-of-${first.value}`, implementation.value],
        [`build-of-${second.value}`, implementation.value],
      ].sort((a, b) => a.join().localeCompare(b.join())),
    );
    expect(await placed(relayed)).toEqual([
      [`run-of-${relayed.value}`, work.stationId.value],
    ]);

    // The review run the person's words ordered passes the task back to Implementation.
    const relay = RunId.of(`relay-of-${relayed.value}`);
    work.triggers.set(relay.value, { kind: 'said', notePosition: 1 });
    await recording.passed({
      taskId: relayed,
      runId: relay,
      from: work.stationId,
      to: implementation,
      at: new Date(AT.getTime() + 60_000),
    });
    await attribute();
    expect(await placed(relayed)).toEqual([
      [`build-of-${relayed.value}`, implementation.value],
    ]);

    const pattern = await app
      .get<PatternRepository>(PATTERNS)
      .withKey(
        LineId.of(work.lineId.value),
        'corrections',
        'docs-not-updated-with-api-change',
      );
    expect(pattern?.searchedStation).toEqual(implementation);
    expect(
      await db
        .select({ stationId: schema.patternMember.stationId })
        .from(schema.patternMember)
        .where(eq(schema.patternMember.patternId, pattern?.id.value ?? '')),
    ).toEqual(
      Array.from({ length: 4 }, () => ({ stationId: implementation.value })),
    );
    expect(
      await corrections.ofTask(relayed).then((found) => found.length),
    ).toBe(1);
    lines.maintained = maintained;
  });

  it('reads the attribution queue a page at a time, after the last one read (R8-22c)', async () => {
    const taskId = correctedTask();
    const later = new Date('2099-01-01T00:00:00.000Z');
    const atOf = (commentId: number) =>
      new Date(later.getTime() + (commentId === 7203 ? 1 : 0));
    for (const commentId of [7201, 7202, 7203]) {
      const pullRequest = `https://github.com/acme/api/pull/${commentId}`;
      work.pullRequests.set(pullRequest, taskId);
      await recording.commented({
        workspaceId: team.workspaceId,
        pullRequest,
        repository: 'acme/api',
        commentId,
        body: 'Name the missing resource',
        path: 'src/errors.ts',
        lines: { start: 3, end: 3 },
        outside: false,
        reviewedHead: null,
        at: atOf(commentId),
      });
    }
    const recorded = await corrections.ofTask(taskId);
    const ids = recorded.map((each) => each.id.value);
    await db
      .insert(schema.unattributedCorrection)
      .values(ids.map((correctionId) => ({ correctionId })));

    try {
      const first = await corrections.unattributed(
        1,
        {
          at: new Date(later.getTime() - 1),
          id: CorrectionId.of('0'),
        },
        [],
      );
      const rest = await corrections.unattributed(
        2,
        itemAt(first, 0) ?? null,
        [],
      );

      expect(await corrections.unattributed(100, null, [lineId])).toEqual([]);
      const [tied, last] = [
        recorded.filter((each) => each.at.getTime() === later.getTime()),
        recorded.filter((each) => each.at.getTime() !== later.getTime()),
      ];

      expect([...first, ...rest].map((each) => each.id.value)).toEqual([
        ...tied.map((each) => each.id.value).sort(),
        ...last.map((each) => each.id.value),
      ]);
    } finally {
      await db
        .delete(schema.unattributedCorrection)
        .where(inArray(schema.unattributedCorrection.correctionId, ids));
    }
  });

  it('counts a review of a pull request’s title against the run that wrote the title, not the one that wrote the code (R8-22b)', async () => {
    const opening = StationId.of(randomUUID());
    const implementation = StationId.of(randomUUID());
    classifiedAs = 'pr-title-off-convention';
    classifiedType = 'station';
    classifiedConcerns = 'pull-request';
    const titled = async (taskId: TaskId, reviewId: number) => {
      const pullRequest = `https://github.com/acme/api/pull/${reviewId}`;
      work.pullRequests.set(pullRequest, taskId);
      work.runs.set(taskId.value, [
        {
          runId: RunId.of(`build-of-${taskId.value}`),
          lineId: work.lineId,
          stationId: implementation,
          orderedAt: new Date(AT.getTime() - 120_000),
          heads: [{ folder: 'api', started: 'aaa1111', ended: 'bbb2222' }],
          changed: ['api/src/oncall.ts'],
          pullRequestWrites: [],
        },
        {
          runId: RunId.of(`open-of-${taskId.value}`),
          lineId: work.lineId,
          stationId: opening,
          orderedAt: new Date(AT.getTime() - 60_000),
          heads: [{ folder: 'api', started: 'bbb2222', ended: 'bbb2222' }],
          changed: [],
          pullRequestWrites: [
            { repository: null, at: new Date(AT.getTime() - 30_000) },
          ],
        },
      ]);
      await recording.reviewed({
        workspaceId: team.workspaceId,
        pullRequest,
        repository: 'acme/api',
        reviewId,
        body: 'Title: "api: add GET /oncall/:team/next", like our other PRs.',
        approves: false,
        outside: false,
        reviewedHead: null,
        at: AT,
      });
    };
    const first = correctedTask();
    const second = correctedTask();
    await titled(first, 8101);
    await titled(second, 8102);

    expect(
      (await corrections.ofTasks([first, second])).map(
        (each) => each.stationId,
      ),
    ).toEqual([implementation, implementation]);

    await groupedAll(first, second);
    classifiedAs = 'missing-null-check';
    classifiedType = 'codebase';
    classifiedConcerns = 'change';

    expect(
      (await corrections.ofTasks([first, second])).map((each) => [
        each.stationId,
        each.runId.value.startsWith('open-of-'),
      ]),
    ).toEqual([
      [opening, true],
      [opening, true],
    ]);
    const titles = await app
      .get<PatternRepository>(PATTERNS)
      .withKey(work.lineId, 'corrections', 'pr-title-off-convention');
    expect(titles?.concerns).toBe('pull-request');
    expect(titles?.members.map((each) => each.stationId)).toEqual([
      opening,
      opening,
    ]);
  });

  it('erases the maintenance of a deleted line and resolves its pattern notices', async () => {
    const openPatternNotices = () =>
      db
        .select()
        .from(schema.notice)
        .where(
          and(
            eq(schema.notice.teamId, team.teamId.value),
            eq(schema.notice.form, 'pattern'),
            isNull(schema.notice.resolvedAt),
          ),
        );
    classifiedAs = 'unvalidated-input';
    const first = correctedTask();
    const second = correctedTask();
    await said(first, 1, team.owner.value, 'Validate the port first');
    await said(first, 2, team.owner.value, 'Validate the host too');
    await said(second, 1, team.owner.value, 'Validate the timeout');
    await grouped(first, second);
    classifiedAs = 'missing-null-check';
    await eventually(async () => (await openPatternNotices()).length > 0);
    const waiting = correctedTask();
    await reservedWaiting(waiting);
    behaviour = 'groups';

    await app.get(EraseMaintenance).lineDeleted(work.lineId);

    for (const table of [
      schema.correction,
      schema.pattern,
      schema.taskGrouping,
    ]) {
      expect(
        await db.select().from(table).where(eq(table.lineId, lineId)),
      ).toEqual([]);
    }
    expect((await spendOfTeam()).reserved).not.toContain(sessionOf(waiting));
    await eventually(async () => (await openPatternNotices()).length === 0);
  });

  it('records what a reviewing agent sent back as a correction of the run it reviewed', async () => {
    const taskId = correctedTask();
    const reviewing = RunId.of(`review-of-${taskId.value}`);
    const review = {
      id: StationId.of(randomUUID()),
      name: 'Code Review',
      prompt: null,
      delivers: 'itself' as const,
      deliveryNote: null,
    };
    const maintained = lines.maintained ?? never();
    lines.maintained = {
      ...maintained,
      stations: [...maintained.stations, review],
    };
    work.handoverNotesOf.set(
      reviewing.value,
      'low: Hook and onInvalid are copied a third time. Share them.',
    );
    classifiedAs = 'copied-route-helpers';

    try {
      await recording.passed({
        taskId,
        runId: reviewing,
        from: review.id,
        to: work.stationId,
        at: AT,
      });
      await grouped(taskId);
    } finally {
      lines.maintained = maintained;
      classifiedAs = 'missing-null-check';
    }

    const recorded = (await corrections.ofTask(taskId)).map((each) => ({
      source: each.source,
      key: each.key,
      author: each.author,
      runId: each.runId.value,
      stationId: each.stationId.value,
      classified: each.classification?.verdict ?? null,
    }));
    expect(recorded).toEqual([
      {
        source: 'agent-review',
        key: `agent-review:${reviewing.value}`,
        author: null,
        runId: `run-of-${taskId.value}`,
        stationId: work.stationId.value,
        classified: 'pattern',
      },
    ]);
  });

  describe('what a reviewing agent sent back (R11-P3-6)', () => {
    const reviewOf = async (
      taskId: TaskId,
      note = 'high: the branch conflicts with its base in CHANGELOG.md. Rebase it.',
      beside: readonly string[] = [],
    ) => {
      const reviewing = RunId.of(`review-of-${taskId.value}`);
      const review = {
        id: StationId.of(randomUUID()),
        name: 'Code Review',
        prompt: null,
        delivers: 'itself' as const,
        deliveryNote: null,
      };
      const maintained = lines.maintained ?? never();
      lines.maintained = {
        ...maintained,
        stations: [...maintained.stations, review],
      };
      work.handoverNotesOf.set(reviewing.value, note);
      classifiedAs = 'branch-conflicts-with-base';
      alsoClassifiedAs = beside;

      try {
        await recording.passed({
          taskId,
          runId: reviewing,
          from: review.id,
          to: work.stationId,
          at: AT,
        });
        await grouped(taskId);
      } finally {
        lines.maintained = maintained;
        classifiedAs = 'missing-null-check';
        alsoClassifiedAs = [];
        pushes = [];
      }
    };

    const withPullRequest = (): TaskId => {
      const taskId = correctedTask();
      const task = work.tasks.get(taskId.value) ?? never();
      work.tasks.set(taskId.value, {
        ...task,
        pullRequests: [
          {
            url: `https://github.com/acme/api/pull/${randomInt(1, 100_000)}`,
            merged: false,
            closed: false,
          },
        ],
      });
      work.runs.set(taskId.value, [
        {
          runId: RunId.of(`run-of-${taskId.value}`),
          lineId: LineId.of(lineId),
          stationId: work.stationId,
          orderedAt: AT,
          heads: [{ folder: 'api', started: 'aaa1111', ended: 'abc1234' }],
          changed: [],
          pullRequestWrites: [],
        },
      ]);
      return taskId;
    };

    it('keeps a conflict that later merges to the base caused out of patterns and the rate', async () => {
      const taskId = withPullRequest();
      pushes = [
        {
          head: 'abc1234',
          baseMoved: true,
        },
      ];
      seenRequests.length = 0;

      await reviewOf(taskId);

      expect(
        seenRequests.flatMap((each) =>
          each.corrections.map((corrected) => corrected.outside),
        ),
      ).toEqual(['base-moved']);
      const [kept] = await corrections.ofTask(taskId);
      expect(kept).toMatchObject({
        outside: 'base-moved',
        faultsItsRun: false,
      });
      expect(kept.classification).toEqual({ verdict: 'none' });
      expect(
        (await app.get<PatternRepository>(PATTERNS).ofLine(LineId.of(lineId)))
          .flatMap((each) => each.members)
          .some((each) => each.taskId.equals(taskId)),
      ).toBe(false);
    });

    it('still counts the findings a send-back names beside a conflict the base caused', async () => {
      const taskId = withPullRequest();
      pushes = [
        {
          head: 'abc1234',
          baseMoved: true,
        },
      ];

      await reviewOf(
        taskId,
        'high: the branch conflicts with its base in CHANGELOG.md. Rebase it.\nhigh: the new endpoint has no tests.',
        ['endpoint-without-tests'],
      );

      const [kept] = await corrections.ofTask(taskId);
      expect(kept).toMatchObject({ outside: 'base-moved', faultsItsRun: true });
      expect(
        kept.classification?.verdict === 'pattern'
          ? kept.classification.patterns.map((each) => each.key)
          : [],
      ).toEqual(['endpoint-without-tests']);
    });

    it('sorts a correction again whose cause a second reading finds already known', async () => {
      const taskId = withPullRequest();
      pushes = [{ head: 'abc1234', baseMoved: false }];
      await reviewOf(taskId);
      const [recorded] = await corrections.ofTask(taskId);
      await db
        .insert(schema.causeUnreadCorrection)
        .values({ correctionId: recorded.id.value });
      pushes = [{ head: 'abc1234', baseMoved: true }];
      const reads = gate();
      const commits = gate();
      let isReading = false;
      let isReadyToCommit = false;
      const find = corrections.find.bind(corrections);
      const isSecond = new AsyncLocalStorage<boolean>();
      const finding = vi
        .spyOn(corrections, 'find')
        .mockImplementation(async (ids) => {
          if (isSecond.getStore() === true) {
            isReading = true;
            await reads.opened;
          }

          return find(ids);
        });
      const transaction = app.get<TransactionPort>(TRANSACTION);
      // The second reading, as that of the background worker, on a connection of its own.
      const second = isSecond.run(true, () =>
        transaction.inTransaction(async () => {
          await readCauses();
          isReadyToCommit = true;
          await commits.opened;
        }),
      );

      try {
        await eventually(async () => isReading);
        await readCauses();
        await recording.decided(taskId);
        reads.open();
        await eventually(async () => isReadyToCommit);

        // The sorting begins at once, and may only wait for the lock on the line.
        await grouping.processDue();
        const sorted = grouping.idle();
        await Promise.race([sorted, aLockIsAwaitedIn('pg_advisory_xact_lock')]);
        commits.open();
        await sorted;

        const [kept] = await corrections.ofTask(taskId);
        expect(kept).toMatchObject({
          outside: 'base-moved',
          classification: { verdict: 'none' },
        });
      } finally {
        pushes = [];
        reads.open();
        commits.open();
        finding.mockRestore();
        await second;
      }
    });

    it('takes a conflict recorded before commit order was read out of its pattern once the base is found to have moved (R11-P3-13)', async () => {
      const taskId = withPullRequest();
      // As read then: nothing on the base after the commit the head was built on.
      pushes = [
        {
          head: 'abc1234',
          baseMoved: false,
        },
      ];

      await reviewOf(taskId);

      const [recorded] = await corrections.ofTask(taskId);
      expect(recorded).toMatchObject({ outside: null, faultsItsRun: true });
      await db
        .insert(schema.causeUnreadCorrection)
        .values({ correctionId: recorded.id.value });
      pushes = [
        {
          head: 'abc1234',
          baseMoved: true,
        },
      ];

      try {
        await readCauses();
        await grouped(taskId);
      } finally {
        pushes = [];
      }

      const [kept] = await corrections.ofTask(taskId);
      expect(kept).toMatchObject({
        outside: 'base-moved',
        faultsItsRun: false,
      });
      expect(kept.classification).toEqual({ verdict: 'none' });
      expect(
        (await app.get<PatternRepository>(PATTERNS).ofLine(LineId.of(lineId)))
          .flatMap((each) => each.members)
          .some((each) => each.taskId.equals(taskId)),
      ).toBe(false);
      expect(
        await db
          .select()
          .from(schema.causeUnreadCorrection)
          .where(eq(schema.causeUnreadCorrection.correctionId, kept.id.value)),
      ).toEqual([]);
    });

    it('leaves out a correction that rests, and those of a workspace whose GitHub cannot be asked unless their cause was found', async () => {
      const taskId = withPullRequest();

      await reviewOf(taskId);

      const [recorded] = await corrections.ofTask(taskId);
      const row = eq(
        schema.causeUnreadCorrection.correctionId,
        recorded.id.value,
      );
      await db
        .insert(schema.causeUnreadCorrection)
        .values({ correctionId: recorded.id.value })
        .onConflictDoUpdate({
          target: schema.causeUnreadCorrection.correctionId,
          set: { dueAt: null, found: null },
        });
      const reads = async (resting: {
        corrections?: string[];
        workspaces?: string[];
      }) =>
        (
          await corrections.causeUnread(100, null, new Date(), {
            corrections: [],
            workspaces: [],
            ...resting,
          })
        ).some((each) => each.correction.id.equals(recorded.id));
      const workspaces = [recorded.workspaceId.value];

      try {
        expect(await reads({})).toBe(true);
        expect(await reads({ corrections: [recorded.id.value] })).toBe(false);
        expect(await reads({ workspaces: ['ws_other'] })).toBe(true);
        expect(await reads({ workspaces })).toBe(false);

        await corrections.causeFound(recorded.id, 'base-moved');

        expect(await reads({ workspaces })).toBe(true);
      } finally {
        await db.delete(schema.causeUnreadCorrection).where(row);
      }
    });

    it('stops asking after a week GitHub could not say, shows the cause as unknown, and never overwrites a retraction found meanwhile (R11-P3-30)', async () => {
      const taskId = withPullRequest();

      await reviewOf(taskId);

      const [recorded] = await corrections.ofTask(taskId);
      await db
        .insert(schema.causeUnreadCorrection)
        .values({ correctionId: recorded.id.value, unknownReads: 6 })
        .onConflictDoUpdate({
          target: schema.causeUnreadCorrection.correctionId,
          set: { unknownReads: 6, dueAt: null, found: null },
        });
      pushes = null;

      try {
        await readCauses();
      } finally {
        pushes = [];
      }

      const [row] = await db
        .select()
        .from(schema.causeUnreadCorrection)
        .where(
          eq(schema.causeUnreadCorrection.correctionId, recorded.id.value),
        );
      expect(row).toMatchObject({ unknownReads: 7, found: null });
      expect(row.unknownSince).toBeInstanceOf(Date);
      expect([...(await corrections.causeUnknownOf([recorded.id]))]).toEqual([
        recorded.id.value,
      ]);
      expect(
        (
          await corrections.causeUnread(
            100,
            null,
            new Date(Date.now() + 1e10),
            { corrections: [], workspaces: [] },
          )
        ).map((each) => each.correction.id.value),
      ).not.toContain(recorded.id.value);
      const [unknown] = await corrections.ofTask(taskId);
      expect(unknown).toMatchObject({ outside: null, faultsItsRun: true });

      // A retraction meanwhile is kept for the reader, not marked unknown.
      await corrections.causeKnown(recorded.id, 'retracted');
      await corrections.causeUnknown(recorded.id, 0, new Date());
      await corrections.causeUnknownUntil(recorded.id, 0, new Date());
      const [retracted] = await db
        .select()
        .from(schema.causeUnreadCorrection)
        .where(
          eq(schema.causeUnreadCorrection.correctionId, recorded.id.value),
        );
      expect(retracted).toMatchObject({
        found: 'retracted',
        dueAt: null,
        unknownReads: 0,
        unknownSince: null,
      });
    });

    it('counts a day GitHub could not say once when two servers asked at the same time', async () => {
      const taskId = withPullRequest();

      await reviewOf(taskId);

      const [recorded] = await corrections.ofTask(taskId);
      const later = new Date(Date.now() + 1e9);
      const seen = { unknownReads: 3, dueAt: later, found: null };
      await db
        .insert(schema.causeUnreadCorrection)
        .values({ correctionId: recorded.id.value, ...seen })
        .onConflictDoUpdate({
          target: schema.causeUnreadCorrection.correctionId,
          set: seen,
        });
      const stored = async () => {
        const [row] = await db
          .select()
          .from(schema.causeUnreadCorrection)
          .where(
            eq(schema.causeUnreadCorrection.correctionId, recorded.id.value),
          );
        return row;
      };

      await Promise.all([
        corrections.causeUnknownUntil(recorded.id, 3, later),
        corrections.causeUnknownUntil(recorded.id, 3, later),
      ]);
      expect(await stored()).toMatchObject({ unknownReads: 4 });

      await corrections.causeUnknown(recorded.id, 3, new Date());
      expect(await stored()).toMatchObject({
        unknownReads: 4,
        unknownSince: null,
      });
    });

    it('groups agent-review feedback only once it read on GitHub whether the base moved under it (R11-P3-13)', async () => {
      const taskId = withPullRequest();
      const moved = [
        {
          head: 'abc1234',
          baseMoved: true,
        },
      ];
      let answer = (): void => {};
      pushesAnswered = new Promise((resolve) => {
        answer = resolve;
      });
      readsCausesFirst = false;

      try {
        await reviewOf(taskId);

        const [waiting] = await corrections.ofTask(taskId);
        expect(waiting).toMatchObject({ outside: null, classified: false });
      } finally {
        readsCausesFirst = true;
        pushes = moved;
        pushesAnswered = null;
        answer();
      }

      try {
        await readCauses();
        // Its grouping waits a minute for the read: let that minute pass, once read, or the background worker may hold it again.
        await db
          .update(schema.taskGrouping)
          .set({ jobDueAt: null })
          .where(eq(schema.taskGrouping.taskId, taskId.value));
        await grouped(taskId);
      } finally {
        pushes = [];
      }

      const [kept] = await corrections.ofTask(taskId);
      expect(kept).toMatchObject({
        outside: 'base-moved',
        faultsItsRun: false,
      });
      expect(kept.classification).toEqual({ verdict: 'none' });
    });

    it('marks the pattern member it joins as an agent’s', async () => {
      const taskId = withPullRequest();
      pushes = [
        {
          head: 'abc1234',
          baseMoved: false,
        },
      ];

      await reviewOf(taskId);

      const members = (
        await app.get<PatternRepository>(PATTERNS).ofLine(LineId.of(lineId))
      )
        .flatMap((each) => each.members)
        .filter((each) => each.taskId.equals(taskId));
      expect(members.map((each) => each.by)).toEqual(['agent']);
    });
  });

  it('folds patterns named as the same mistake and counts a correction toward each mistake it names', async () => {
    const patterns = app.get<PatternRepository>(PATTERNS);
    const line = LineId.of(lineId);
    const vague = 'vague-not-found-error-message';
    const cli = 'cli-errors-unlike-sibling-commands';
    const usage = 'cli-usage-line-format';
    const first = correctedTask();
    const second = correctedTask();
    const third = correctedTask();

    try {
      classifiedAs = vague;
      await said(
        first,
        1,
        team.owner.value,
        'Say which incident was not found',
      );
      await grouped(first);

      classifiedAs = cli;
      alsoClassifiedAs = [usage];
      await said(
        second,
        1,
        team.owner.value,
        'Print "error: incident 999 not found", and one usage line',
      );
      await grouped(second);

      classifiedAs = vague;
      alsoClassifiedAs = [];
      sameMistakes = [{ key: cli, into: vague }];
      seenRequests.length = 0;
      await said(third, 1, team.owner.value, 'A bare "not found" again');
      await grouped(third);
    } finally {
      classifiedAs = 'missing-null-check';
      alsoClassifiedAs = [];
      sameMistakes = [];
    }

    const last = itemAt(seenRequests, seenRequests.length - 1);
    const known = last?.patterns.find((each) => each.key === cli);
    expect(known?.examples.map((each) => each.text)).toEqual([
      'Print "error: incident 999 not found", and one usage line',
    ]);

    const kept = await patterns.withKey(line, 'corrections', vague);
    expect(kept?.tally).toEqual({ seen: 3, tasks: 3 });
    expect(kept?.state).toBe('surfaced');
    expect(await patterns.withKey(line, 'corrections', cli)).toBeNull();
    expect(
      (await patterns.withKey(line, 'corrections', usage))?.members.map(
        (each) => each.taskId.value,
      ),
    ).toEqual([second.value]);
    const named = await corrections.ofTask(second);
    expect(named.map((each) => each.classification)).toEqual([
      {
        verdict: 'pattern',
        patterns: [
          expect.objectContaining({ key: cli }),
          expect.objectContaining({ key: usage }),
        ],
      },
    ]);
  });

  it('folds the patterns that the same words were sorted into on different tasks, and keeps other words apart (DOP-53)', async () => {
    const patterns = app.get<PatternRepository>(PATTERNS);
    const line = LineId.of(lineId);
    const ask =
      'This needs a test that fails without the change. Tests should come with the change itself.';
    const keys = [
      'change-without-test',
      'missing-test-with-change',
      'tests-left-out-of-change',
    ];
    const tasks = keys.map(() => correctedTask());
    const other = correctedTask();

    try {
      classifiedType = 'station';
      for (const [index, key] of keys.entries()) {
        classifiedAs = key;
        await said(tasks[index], 1, team.owner.value, ask);
        await groupedAll(tasks[index]);
      }
      classifiedAs = 'docs-not-updated-with-change';
      await said(
        other,
        1,
        team.owner.value,
        'The README still describes the old endpoint, update it with the change.',
      );
      await groupedAll(other);
    } finally {
      classifiedAs = 'missing-null-check';
      classifiedType = 'codebase';
    }

    const kept = await patterns.withKey(line, 'corrections', keys[0]);
    expect(kept?.tally).toEqual({ seen: 3, tasks: 3 });
    expect(kept?.state).toBe('surfaced');
    expect(await patterns.withKey(line, 'corrections', keys[1])).toBeNull();
    expect(await patterns.withKey(line, 'corrections', keys[2])).toBeNull();
    expect(
      (
        await patterns.withKey(
          line,
          'corrections',
          'docs-not-updated-with-change',
        )
      )?.tally,
    ).toEqual({ seen: 1, tasks: 1 });
  });

  it('reserves each grouping session before it orders it and stops at the monthly cap', async () => {
    behaviour = 'waits';
    ordered.clear();
    const burst = Array.from({ length: 30 }, () => correctedTask());
    for (const each of burst) {
      await said(each, 1, team.owner.value, 'Null check the port');
    }

    await grouped(...burst);
    behaviour = 'groups';

    const spend = await spendOfTeam();
    expect(spend.reserved.length).toBe(ordered.size);
    expect(ordered.size).toBeLessThan(burst.length);
    expect(
      spend.spentUsd + spend.reserved.length * ESTIMATED_SESSION_USD,
    ).toBeLessThan(GROUPING_CAP_PER_LINE_USD + ESTIMATED_SESSION_USD);
  });

  it('gives the grouping spend once for the team, not for each line, and only to its people', async () => {
    const spend = await spendOfTeam();
    const path = `/api/teams/${team.teamId.value}/maintenance/grouping-spend`;

    expect(
      bodyOf(
        await served(app)
          .get(path)
          .set(TEST_USER_HEADER, team.owner.value)
          .expect(200),
      ),
    ).toEqual({
      month: spend.month,
      spentUsd: spend.spentUsd,
      capUsd: GROUPING_CAP_PER_LINE_USD,
      unpriced: spend.unpriced,
      estimated: spend.estimated,
      lines: 1,
      heldTasks: 0,
      heldUntil: null,
    });
    expect(await linePatterns()).not.toHaveProperty('spend');
    await served(app).get(path).set(TEST_USER_HEADER, randomUUID()).expect(404);
  });

  it('holds a task only briefly while reserved sessions fill the cap (DOP-57)', async () => {
    const spend = await spendOfTeam();
    const ofMonth = and(
      eq(schema.groupingSpend.teamId, team.teamId.value),
      eq(schema.groupingSpend.month, spend.month),
    );
    const taskId = correctedTask();

    await db
      .update(schema.groupingSpend)
      .set({
        spentUsd: 0,
        reserved: Array.from(
          { length: GROUPING_CAP_PER_LINE_USD / ESTIMATED_SESSION_USD },
          () => randomUUID(),
        ),
      })
      .where(ofMonth);
    try {
      await said(taskId, 1, team.owner.value, 'Null check the port');
      await grouped(taskId);

      const held = firstOf(
        await db
          .select()
          .from(schema.taskGrouping)
          .where(eq(schema.taskGrouping.taskId, taskId.value)),
      );
      expect(held?.pending).toBe(true);
      expect(held?.jobDueAt?.getTime()).toBeLessThan(
        Date.now() + 60 * 60 * 1000,
      );
    } finally {
      await db
        .update(schema.groupingSpend)
        .set({ spentUsd: spend.spentUsd, reserved: spend.reserved })
        .where(ofMonth);
      await db
        .update(schema.taskGrouping)
        .set({ pending: false })
        .where(eq(schema.taskGrouping.taskId, taskId.value));
    }
  });

  describe('when the cap is spent', () => {
    const heldSubject = (month: string) => `correction grouping held ${month}`;

    const heldNotices = (month: string) =>
      db
        .select()
        .from(schema.notice)
        .where(
          and(
            eq(schema.notice.teamId, team.teamId.value),
            eq(schema.notice.subject, heldSubject(month)),
          ),
        );

    const groupingSpendShown = async () =>
      bodyOf(
        await served(app)
          .get(`/api/teams/${team.teamId.value}/maintenance/grouping-spend`)
          .set(TEST_USER_HEADER, team.owner.value)
          .expect(200),
      );

    // Two corrected tasks of a team that spent its cap, until the test ends.
    const whileSpent = async (
      test: (tasks: readonly TaskId[], month: string) => Promise<void>,
    ): Promise<void> => {
      const spend = await spendOfTeam();
      const ofMonth = and(
        eq(schema.groupingSpend.teamId, team.teamId.value),
        eq(schema.groupingSpend.month, spend.month),
      );
      const tasks = [correctedTask(), correctedTask()];

      await db
        .update(schema.groupingSpend)
        .set({ spentUsd: GROUPING_CAP_PER_LINE_USD, reserved: [] })
        .where(ofMonth);
      try {
        for (const each of tasks) {
          await said(each, 1, team.owner.value, 'Null check the port');
        }
        await test(tasks, spend.month);
      } finally {
        await db
          .update(schema.groupingSpend)
          .set({ spentUsd: spend.spentUsd, reserved: spend.reserved })
          .where(ofMonth);
        await db
          .update(schema.taskGrouping)
          .set({ pending: false })
          .where(
            inArray(
              schema.taskGrouping.taskId,
              tasks.map((each) => each.value),
            ),
          );
      }
    };

    it('tells the team once a month that grouping is held, and shows the held tasks (DOP-57)', async () => {
      await whileSpent(async (tasks, month) => {
        const until = nextMonthStart(new Date());

        await grouped(...tasks);

        const notices = await heldNotices(month);
        expect(notices).toHaveLength(1);
        expect(notices[0]?.headline).toContain(
          `Corrections wait until ${until.toISOString().slice(0, 10)}`,
        );
        expect(await groupingSpendShown()).toMatchObject({
          heldTasks: tasks.length,
          heldUntil: until.toISOString(),
        });
      });
    });

    it('holds both of two tasks it refuses at the same moment, with one notice', async () => {
      await whileSpent(async (tasks, month) => {
        const notices = app.get<NoticeRepository>(NOTICE_REPOSITORY);
        const about = notices.about.bind(notices);
        const processDue = grouping.processDue.bind(grouping);
        let looked = 0;
        let bothLooked = (): void => {};
        const untilBothLooked = new Promise<void>((resolve) => {
          bothLooked = resolve;
        });

        await db
          .delete(schema.notice)
          .where(
            and(
              eq(schema.notice.teamId, team.teamId.value),
              eq(schema.notice.subject, heldSubject(month)),
            ),
          );
        // The worker stands still, so that this test alone starts the two.
        vi.spyOn(grouping, 'processDue').mockResolvedValue();
        await grouping.idle();
        for (const each of tasks) {
          await recording.decided(each);
        }
        // Each looks for the notice before either stores it.
        vi.spyOn(notices, 'about').mockImplementation(async (input) => {
          const found = await about(input);

          if (input.subject.value === heldSubject(month) && looked < 2) {
            looked += 1;
            if (looked === 2) {
              bothLooked();
            }
            await untilBothLooked;
          }

          return found;
        });

        await Promise.all([processDue(), processDue()]);
        await grouping.idle();

        expect(looked).toBe(2);
        expect(await heldNotices(month)).toHaveLength(1);
        expect(await groupingSpendShown()).toMatchObject({
          heldTasks: tasks.length,
        });
      });
    });
  });

  it('counts a message or a review comment at a station only once it names a pattern, as a run it faults', async () => {
    const stationId = StationId.of(randomUUID());
    const at = new Date('2001-02-03T04:05:06.000Z');
    const noted = (source: 'message' | 'review-comment', key: string) => {
      const taskId = correctedTask();

      return Correction.noted({
        id: CorrectionId.of(randomUUID()),
        workspaceId: team.workspaceId,
        teamId: team.teamId,
        lineId: work.lineId,
        stationId,
        taskId,
        runId: RunId.of(`run-of-${taskId.value}`),
        source,
        key,
        text: 'Decisions: keep 365 days',
        place: null,
        pair: null,
        reviewedHead: null,
        notePosition: source === 'message' ? 1 : null,
        author: null,
        at,
      });
    };
    const unclassified = noted('message', 'note:1');
    const answer = noted('message', 'note:1');
    const mistake = noted('message', 'note:1');
    const review = noted('review-comment', 'review:1');
    const thanks = noted('review-comment', 'review:3');
    const nullCheck = patternClassification({
      key: 'missing-null-check',
      summary: 'Leaves out a null check',
      type: 'codebase',
    });

    for (const each of [unclassified, answer, mistake, review, thanks]) {
      await corrections.add(each);
    }
    await corrections.save(answer.classifiedAs(NOT_A_PATTERN));
    await corrections.save(mistake.classifiedAs(nullCheck));
    await corrections.save(review.classifiedAs(nullCheck));
    // A review comment of "Thanks." names no mistake, so it faults no run.
    await corrections.save(thanks.classifiedAs(NOT_A_PATTERN));

    expect(
      await corrections.countAtStation(
        stationId.value,
        at,
        new Date(at.getTime() + 1),
      ),
    ).toBe(2);
  });
});
