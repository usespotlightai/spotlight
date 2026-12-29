import { randomInt, randomUUID } from 'node:crypto';

import {
  GITHUB_WEBHOOKS,
  type GitHubWebhooksPort,
} from '@github/application/ports/github-webhooks.port';
import { PullRequestSync } from '@github/application/services/pull-request-sync.service';
import {
  CORRECTION_GROUPER,
  type CorrectionGrouperPort,
} from '@maintenance/application/ports/correction-grouper.port';
import {
  LINES,
  type LinesPort,
  type MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import {
  PULL_REQUEST_MERGES,
  type PullRequestMergesPort,
} from '@maintenance/application/ports/pull-request-merges.port';
import {
  type AwaitedHandBack,
  type CompletedTask,
  type CorrectedTask,
  type FiledMaintenanceTask,
  type NoteAt,
  type PersonNote,
  type ProducingRun,
  WORK,
  type WorkPort,
} from '@maintenance/application/ports/work.port';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import { GroupCorrections } from '@maintenance/application/services/group-corrections.service';
import { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import { reported } from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import { patternClassification } from '@maintenance/domain/value-objects/correction-classification.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import { itemAt } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { insertReader } from './support/reader';
import * as schema from './support/schema';
import { type CreatedTeam, createTeam } from './support/team';
import { writtenMeanwhile } from './support/written-meanwhile';

const AT = new Date(Date.now() - 60 * 60 * 1000);

const HOUR = 60 * 60 * 1000;

const ago = (hours: number) =>
  new Date(Date.now() - hours * HOUR).toISOString();

const REASON =
  'Raising the default timeout hides slow tests instead of fixing them. The two slow tests already have their own timeouts.';

interface PatternBody {
  readonly id: string;
  readonly state: string;
  readonly route: { readonly kind: string } | null;
  readonly fixRevert: {
    readonly pullRequest: string;
    readonly number: number | null;
    readonly reason: string | null;
    readonly fix: string | null;
    readonly fixNumber: number | null;
  } | null;
}

interface LineBody {
  readonly measures: {
    readonly filed: number;
    readonly merged: number;
    readonly closed: number;
  };
  readonly patterns: readonly PatternBody[];
}

class FakeWork implements WorkPort {
  readonly tasks = new Map<string, CorrectedTask>();
  readonly completed = new Map<string, CompletedTask>();
  readonly notes = new Map<string, PersonNote>();
  readonly filedIds: TaskId[] = [];
  readonly pullRequests = new Map<string, TaskId>();
  readonly merges = new Map<string, Date>();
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

  async saidWith(): Promise<PersonNote | null> {
    return null;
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

  async producingRuns(): Promise<ProducingRun[]> {
    return [];
  }

  async runBefore() {
    return null;
  }

  async triggersOf() {
    return new Map();
  }

  async handoverNotes() {
    return [];
  }

  async ownWordsAt(): Promise<null> {
    return null;
  }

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
    return null;
  }

  async file(_task: FiledMaintenanceTask): Promise<TaskId> {
    const id = TaskId.of(randomUUID());
    this.filedIds.push(id);
    return id;
  }

  // What the filed tasks were told.
  readonly told: string[][] = [];

  async note(taskId: TaskId, text: string): Promise<void> {
    this.told.push([taskId.value, text]);
  }

  async mergedPullRequests(taskIds: readonly TaskId[]) {
    return taskIds.flatMap((taskId) =>
      (this.tasks.get(taskId.value)?.pullRequests ?? []).flatMap(({ url }) => {
        const mergedAt = this.merges.get(url);
        return mergedAt ? [{ taskId, url, mergedAt }] : [];
      }),
    );
  }

  async tasksMergedAt() {
    return [];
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

const grouper: CorrectionGrouperPort = {
  group: async (request) => ({
    status: 'grouped',
    classifications: new Map(
      request.corrections.map((each) => [
        each.id,
        patternClassification({
          key: 'slow-tests-time-out',
          summary: 'Slow migration tests time out under load',
          type: 'codebase',
        }),
      ]),
    ),
    sameMistakes: [],
    charge: reported({ amount: 0.01, currency: 'USD' }),
  }),
  roundOf: () => null,
};

let app: INestApplication;
let db: DrizzleDatabase;
let team: CreatedTeam;
let work: FakeWork;
let lines: FakeLines;
let repository: string;
let installation: number;

const urlOf = (number: number) =>
  `https://github.com/${repository}/pull/${number}`;

const mergedPullRequest = (
  number: number,
  over: Record<string, unknown> = {},
): Record<string, unknown> => ({
  number,
  html_url: urlOf(number),
  title: `Change ${number}`,
  body: null,
  state: 'closed',
  merged: true,
  merged_at: ago(1),
  closed_at: ago(1),
  merge_commit_sha: 'c'.repeat(40),
  user: { login: 'ada', type: 'User' },
  head: { ref: `change-${number}` },
  created_at: ago(3),
  additions: 10,
  deletions: 2,
  changed_files: 1,
  ...over,
});

const deliver = (event: string, body: Record<string, unknown>) =>
  app.get<GitHubWebhooksPort>(GITHUB_WEBHOOKS).receive({
    headers: { 'x-github-event': event },
    body: {
      installation: { id: installation },
      repository: { full_name: repository },
      ...body,
    },
    raw: null,
  });

const drained = <T>(check: () => Promise<T | null | undefined | false>) =>
  eventually(async () => {
    await app.get(EventDelivery).drain(2_000);
    return check();
  }, 60_000);

const correctedTask = (): TaskId => {
  const id = TaskId.of(randomUUID());
  work.tasks.set(id.value, {
    id,
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    lineId: work.lineId,
    title: 'Speed up the migration tests',
    finishedAt: null,
    pullRequests: [],
  });
  return id;
};

const said = async (
  taskId: TaskId,
  position: number,
  text: string,
): Promise<void> => {
  work.notes.set(`${taskId.value}:${position}`, {
    position,
    voice: 'person',
    author: UserId.of(team.owner.value),
    text,
    at: AT,
    movedTo: null,
  });
  await app.get(RecordCorrections).noted(taskId, position, 'message');
};

const grouped = async (...tasks: readonly TaskId[]): Promise<void> => {
  for (const each of tasks) {
    await app.get(RecordCorrections).decided(each);
  }
  for (let pass = 0; pass <= tasks.length; pass += 1) {
    await app.get(GroupCorrections).processDue();
    await app.get(GroupCorrections).idle();
  }
};

const linePatterns = async (): Promise<LineBody> =>
  bodyOf<LineBody>(
    await served(app)
      .get(
        `/api/teams/${team.teamId.value}/lines/${team.line.id.value}/maintenance/patterns`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  );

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
      .useValue(grouper),
  );
  db = app.get(DRIZZLE);
});

beforeEach(async () => {
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `reverted-${randomUUID().slice(0, 8)}`,
  );
  repository = `acme/api-${randomUUID().slice(0, 8)}`;
  await db
    .insert(schema.lineRepository)
    .values({ lineId: team.line.id.value, repository });
  installation = randomInt(1_000_000, 9_000_000);
  await db.insert(schema.githubConnection).values({
    workspaceId: team.workspaceId.value,
    installationId: String(installation),
    version: 1,
  });
  const build = {
    id: StationId.of(randomUUID()),
    name: 'Build',
    prompt: null,
    delivers: 'itself' as const,
    deliveryNote: null,
  };
  work.lineId = team.line.id;
  work.stationId = build.id;
  lines.maintained = {
    id: team.line.id,
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    name: 'Default',
    repositories: [repository],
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
});

afterAll(async () => {
  await app.close();
});

// A pattern filed to a task whose pull request 155 is open.
const patternWithOpenFix = async () => {
  const first = correctedTask();
  const second = correctedTask();
  await said(first, 1, 'The migration test timed out again');
  await said(first, 2, 'Give the slow migration test more time');
  await said(second, 1, 'The migration tests time out under load');
  await grouped(first, second);

  const surfaced = (await linePatterns()).patterns.find(
    (each) => each.state === 'surfaced',
  );
  if (!surfaced) {
    throw new Error('the pattern did not surface');
  }

  const file = (person: string) =>
    served(app)
      .post(
        `/api/teams/${team.teamId.value}/maintenance/patterns/${surfaced.id}/file`,
      )
      .set(TEST_USER_HEADER, person);
  // One who reads the workspace and is not on the team sees the pattern, but neither files nor dismisses it.
  const reader = await insertReader(db, team.workspaceId);
  const seen = await served(app)
    .get(`/api/teams/${team.teamId.value}/maintenance/patterns/${surfaced.id}`)
    .set(TEST_USER_HEADER, reader)
    .expect(200);
  expect(seen.body).toMatchObject({
    filingBlock: 'may-not-file',
    mayChange: false,
  });
  const refused = await file(reader).expect(403);
  expect(JSON.stringify(refused.body)).toContain(
    'Only members of the team and workspace admins can file its patterns.',
  );
  const notDismissed = await served(app)
    .post(
      `/api/teams/${team.teamId.value}/maintenance/patterns/${surfaced.id}/dismiss`,
    )
    .set(TEST_USER_HEADER, reader)
    .expect(403);
  expect(JSON.stringify(notDismissed.body)).toContain(
    'Only members of the team and workspace admins can dismiss its patterns.',
  );
  await file(team.owner.value).expect(200);
  const fixTask = itemAt(work.filedIds, work.filedIds.length - 1);
  if (!fixTask) {
    throw new Error('no maintenance task was filed');
  }
  work.pullRequests.set(urlOf(155), fixTask);
  work.tasks.set(fixTask.value, {
    id: fixTask,
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    lineId: work.lineId,
    title: 'Stop slow migration tests timing out',
    finishedAt: null,
    pullRequests: [{ url: urlOf(155), merged: false, closed: false }],
  });

  return { surfaced, fixTask };
};

// A pattern whose fix, pull request 155 of its task, merged.
const patternWithMergedFix = async () => {
  const { surfaced, fixTask } = await patternWithOpenFix();

  await deliver('pull_request', {
    action: 'closed',
    pull_request: mergedPullRequest(155, {
      title: 'Raise the default test timeout to 30s',
    }),
  });
  const fixing = await drained(async () =>
    (await linePatterns()).patterns.find(
      (each) => each.id === surfaced.id && each.state === 'fixing',
    ),
  );
  expect(fixing.fixRevert).toBeNull();
  expect((await linePatterns()).measures).toMatchObject({
    filed: 1,
    merged: 1,
    closed: 0,
  });

  return { surfaced, fixTask };
};

const REVERTED_BY = [
  {
    made: 'with the revert button of GitHub',
    title: 'Revert "Raise the default test timeout to 30s"',
    body: () => `Reverts ${repository}#155\n\n${REASON}`,
  },
  {
    made: 'with git revert of the squash commit',
    title: 'Revert "Raise the default test timeout to 30s (#155)"',
    body: () => REASON,
  },
];

// The pull requests that the task of the fix has by now, with when each merged.
const taskMerged = (
  fixTask: TaskId,
  merged: Readonly<Record<number, string>>,
): void => {
  const task = work.tasks.get(fixTask.value);
  if (!task) {
    throw new Error('the fix has no task');
  }
  const pullRequests = Object.entries(merged).map(([number, at]) => {
    const url = urlOf(Number(number));
    work.pullRequests.set(url, fixTask);
    work.merges.set(url, new Date(at));
    return { url, merged: true, closed: true };
  });
  work.tasks.set(fixTask.value, { ...task, pullRequests });
};

const landed = (number: number, at: string) =>
  deliver('pull_request', {
    action: 'closed',
    pull_request: mergedPullRequest(number, { merged_at: at, closed_at: at }),
  });

const revertLanded = (number: number, fix: number, at: string) =>
  deliver('pull_request', {
    action: 'closed',
    pull_request: mergedPullRequest(number, {
      title: `Revert "Change ${fix}"`,
      body: `Reverts ${repository}#${fix}\n\n${REASON}`,
      merged_at: at,
      closed_at: at,
    }),
  });

const patternIn = async (id: string, state: string) =>
  (await linePatterns()).patterns.find(
    (each) => each.id === id && each.state === state,
  );

// How far ahead of now the last sweep of this file ran. The app keeps that time, also once the clock is right again, so each sweep has to be later than all before it.
let sweptAhead = HOUR;

// Sweeps until the check holds. A sweep leaves a pattern that another writer changes meanwhile, as the grouping of the revert's correction does, to the next one, which is due an hour later: so each try is one sweep further on.
const swept = <T>(
  clock: MockInstance<ClockPort['now']>,
  check: () => Promise<T | null | undefined | false>,
) =>
  eventually(async () => {
    sweptAhead += HOUR + 60_000;
    clock.mockReturnValue(new Date(Date.now() + sweptAhead));
    await app.get(FollowThrough).processDue();
    return check();
  });

const landedAgain = async (id: string) =>
  bodyOf<{
    readonly fixLandedAgain: Readonly<Record<string, unknown>> | null;
  }>(
    await served(app)
      .get(`/api/teams/${team.teamId.value}/maintenance/patterns/${id}`)
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  ).fixLandedAgain;

// The headlines of the open notices that a fix was reverted.
const openRevertNotices = async (id: string) =>
  (
    await db
      .select({
        headline: schema.notice.headline,
        subject: schema.notice.subject,
      })
      .from(schema.notice)
      .where(
        and(
          eq(schema.notice.link, `insights?tab=patterns&pattern=${id}`),
          isNull(schema.notice.resolvedAt),
        ),
      )
  )
    .filter((each) => each.subject.includes('fix reverted'))
    .map((each) => each.headline);

describe('maintenance after a person reverts the fix of a pattern', () => {
  it.each(REVERTED_BY)(
    'sends the pattern back to the team with the reason of the revert, counts the filing as closed, and raises a notice (revert made $made)',
    async (reverting) => {
      const { surfaced, fixTask } = await patternWithMergedFix();

      await deliver('pull_request', {
        action: 'closed',
        pull_request: mergedPullRequest(162, {
          title: reverting.title,
          body: reverting.body(),
        }),
      });

      const reopened = await drained(async () =>
        (await linePatterns()).patterns.find(
          (each) => each.id === surfaced.id && each.state === 'surfaced',
        ),
      );
      expect(reopened).toMatchObject({
        route: null,
        fixRevert: {
          pullRequest: urlOf(162),
          number: 162,
          reason: REASON,
          fix: urlOf(155),
          fixNumber: 155,
        },
      });
      expect((await linePatterns()).measures).toMatchObject({
        filed: 1,
        merged: 0,
        closed: 1,
      });

      const notice = await drained(async () =>
        (
          await db
            .select()
            .from(schema.notice)
            .where(
              and(
                eq(schema.notice.teamId, team.teamId.value),
                eq(schema.notice.form, 'pattern'),
              ),
            )
        ).find((each) => each.subject.includes('fix reverted')),
      );
      expect(notice).toMatchObject({
        link: `insights?tab=patterns&pattern=${surfaced.id}`,
        headline: 'The fix was reverted in #162',
        autoResolve: false,
      });
      expect(notice.points).toEqual([
        REASON,
        'The pattern waits for the team again. File a new task, or dismiss the pattern.',
      ]);
      expect(
        (
          await db
            .select({ subject: schema.notice.subject })
            .from(schema.notice)
            .where(
              and(
                eq(schema.notice.teamId, team.teamId.value),
                eq(schema.notice.link, notice.link),
                isNull(schema.notice.resolvedAt),
              ),
            )
        ).map((each) => each.subject),
      ).toEqual([notice.subject]);

      const revert = await drained(async () =>
        (
          await db
            .select()
            .from(schema.correction)
            .where(
              and(
                eq(schema.correction.taskId, fixTask.value),
                eq(schema.correction.source, 'revert'),
              ),
            )
        ).find(Boolean),
      );
      expect(revert.text).toBe(
        `The change was reverted by ${urlOf(162)}. The reason: ${REASON}`,
      );
    },
  );

  it('checks the fix again once the same task lands it with another pull request, resolves the notice, and tells of both', async () => {
    const { surfaced, fixTask } = await patternWithMergedFix();
    await revertLanded(162, 155, ago(0.8));
    await drained(() => patternIn(surfaced.id, 'surfaced'));
    await drained(async () => (await openRevertNotices(surfaced.id)).length);
    expect(await landedAgain(surfaced.id)).toBeNull();

    // One time for both, as GitHub names one: read twice, the clock can move in between.
    const landedAt = ago(0.5);
    taskMerged(fixTask, { 155: ago(1), 170: landedAt });
    await landed(170, landedAt);

    const again = await drained(() => patternIn(surfaced.id, 'fixing'));
    expect(again).toMatchObject({ route: { kind: 'task' }, fixRevert: null });
    expect((await linePatterns()).measures).toMatchObject({
      filed: 1,
      merged: 1,
      closed: 0,
    });
    await drained(
      async () => (await openRevertNotices(surfaced.id)).length === 0,
    );
    expect(await landedAgain(surfaced.id)).toEqual({
      pullRequest: urlOf(170),
      number: 170,
      revertedBy: urlOf(162),
      reason: REASON,
      reverted: urlOf(155),
    });
  });

  it('keeps checking the fix that landed again when it hears the revert only after it, and sends the pattern back at the revert of that one', async () => {
    const { surfaced, fixTask } = await patternWithMergedFix();
    // One time for both, as GitHub names one: read twice, the clock can move in between.
    const landedAt = ago(0.5);
    taskMerged(fixTask, { 155: ago(1), 170: landedAt });
    await landed(170, landedAt);
    await revertLanded(162, 155, ago(0.8));

    await drained(() => landedAgain(surfaced.id));
    expect(await patternIn(surfaced.id, 'fixing')).toBeDefined();
    expect((await linePatterns()).measures).toMatchObject({
      filed: 1,
      merged: 1,
      closed: 0,
    });
    expect(await openRevertNotices(surfaced.id)).toEqual([]);

    await revertLanded(171, 170, ago(0.2));

    const reopened = await drained(() => patternIn(surfaced.id, 'surfaced'));
    expect(reopened.fixRevert).toMatchObject({ number: 171, fixNumber: 170 });
    expect((await linePatterns()).measures).toMatchObject({
      filed: 1,
      merged: 0,
      closed: 1,
    });
    await drained(async () => (await openRevertNotices(surfaced.id)).length);
    expect(await openRevertNotices(surfaced.id)).toEqual([
      'The fix was reverted in #171',
    ]);
  });

  it.each([
    { than: 'the revert is followed', open: patternWithMergedFix },
    { than: 'the merge and the revert are followed', open: patternWithOpenFix },
  ])(
    'says the same of the revert when its correction is sorted into the pattern before $than',
    async ({ open }) => {
      const { surfaced, fixTask } = await open();
      const revertedAt = new Date(ago(0.8));
      const heard = {
        workspaceId: team.workspaceId,
        pullRequest: urlOf(155),
        revertedBy: urlOf(162),
        reason: REASON,
      };
      await app
        .get(RecordCorrections)
        .reverted({ ...heard, repository, at: revertedAt });
      await grouped(fixTask);
      const sorted = await db
        .select({ source: schema.correction.source })
        .from(schema.patternMember)
        .innerJoin(
          schema.correction,
          eq(schema.correction.id, schema.patternMember.correctionId),
        )
        .where(eq(schema.patternMember.patternId, surfaced.id));
      expect(sorted).toContainEqual({ source: 'revert' });
      // It opens nothing by itself: a line that files by itself would file the pattern again.
      expect(await patternIn(surfaced.id, 'surfaced')).toBeUndefined();

      taskMerged(fixTask, { 155: ago(1) });
      await app.get(FollowThrough).closed({
        workspaceId: team.workspaceId,
        pullRequest: urlOf(155),
        merged: true,
        closedAt: new Date(ago(1)),
        recordedAt: new Date(),
      });

      for (let times = 0; times < 2; times += 1) {
        await app
          .get(FollowThrough)
          .reverted({ ...heard, recordedAt: new Date() });
      }

      const { measures, patterns } = await linePatterns();
      expect(patterns.find((each) => each.id === surfaced.id)).toMatchObject({
        state: 'surfaced',
        fixRevert: {
          pullRequest: urlOf(162),
          number: 162,
          reason: REASON,
          fix: urlOf(155),
          fixNumber: 155,
        },
      });
      expect(measures).toMatchObject({ filed: 1, merged: 0, closed: 1 });
      await drained(async () => (await openRevertNotices(surfaced.id)).length);
      expect(await openRevertNotices(surfaced.id)).toEqual([
        'The fix was reverted in #162',
      ]);
    },
  );

  it('finds the patterns whose fix was reverted once they resolved or came back, by a correction that says so and that nobody retracted', async () => {
    const patterns = app.get<PatternRepository>(PATTERNS);
    const { surfaced, fixTask } = await patternWithMergedFix();
    const id = PatternId.of(surfaced.id);
    const found = async () =>
      (await patterns.fixedInRevertedTasks(new Date(ago(48)))).some((each) =>
        each.id.equals(id),
      );
    const storedAs = (over: Partial<typeof schema.pattern.$inferInsert>) =>
      db
        .update(schema.pattern)
        .set(over)
        .where(eq(schema.pattern.id, surfaced.id));
    const revertOf = (number: number) =>
      app.get(RecordCorrections).reverted({
        workspaceId: team.workspaceId,
        pullRequest: urlOf(number),
        repository,
        revertedBy: urlOf(number + 1),
        reason: REASON,
        // The last update of the pull request, before the fix counted as merged.
        at: new Date(ago(2)),
      });

    // Another task's revert, and what a person said on the task of the fix before it merged.
    const other = correctedTask();
    work.pullRequests.set(urlOf(300), other);
    await revertOf(300);
    work.notes.set(`${fixTask.value}:1`, {
      position: 1,
      voice: 'person',
      author: UserId.of(team.owner.value),
      text: 'Name the limit',
      at: new Date(ago(3)),
      movedTo: null,
    });
    await app.get(RecordCorrections).noted(fixTask, 1, 'message');
    await storedAs({ state: 'resolved' });
    expect(await found()).toBe(false);

    await revertOf(155);
    expect(await found()).toBe(true);

    // Long fixed, or long back: no revert of that fix is heard any more.
    await storedAs({ fixingSince: new Date(ago(49)) });
    expect(await found()).toBe(false);
    await storedAs({
      state: 'surfaced',
      routeKind: null,
      fixingSince: null,
      surfacedAt: new Date(ago(49)),
    });
    expect(await found()).toBe(false);
    await storedAs({
      state: 'resolved',
      routeKind: 'task',
      fixingSince: new Date(ago(1)),
      surfacedAt: new Date(ago(3)),
    });
    expect(await found()).toBe(true);

    await storedAs({ state: 'fixing' });
    expect(await found()).toBe(false);
    expect(await patterns.cameBackAfter(fixTask)).toEqual([]);

    await storedAs({ state: 'surfaced', routeKind: null, fixingSince: null });
    expect(await found()).toBe(true);
    expect(
      (await patterns.cameBackAfter(fixTask)).map((each) => each.id.value),
    ).toEqual([surfaced.id]);

    await db
      .update(schema.correction)
      .set({ outsideCause: 'retracted' })
      .where(
        and(
          eq(schema.correction.taskId, fixTask.value),
          eq(schema.correction.source, 'revert'),
        ),
      );
    expect(await found()).toBe(false);
  });

  it('never names a revert older than the fix once GitHub’s pull requests are deleted, unless nothing else merged', async () => {
    const { surfaced, fixTask } = await patternWithMergedFix();
    const clock = vi.spyOn(app.get<ClockPort>(CLOCK), 'now');
    const storedAs = (over: Partial<typeof schema.pattern.$inferInsert>) =>
      db
        .update(schema.pattern)
        .set(over)
        .where(eq(schema.pattern.id, surfaced.id));
    const stateAfterSweep = () =>
      swept(clock, async () =>
        (await linePatterns()).patterns.find((each) => each.id === surfaced.id),
      );

    try {
      await revertLanded(162, 155, ago(0.8));
      await drained(() => patternIn(surfaced.id, 'surfaced'));
      await drained(async () => (await openRevertNotices(surfaced.id)).length);
      const landedAt = ago(0.5);
      taskMerged(fixTask, { 155: ago(1), 170: landedAt });
      await landed(170, landedAt);
      await drained(() => patternIn(surfaced.id, 'fixing'));
      await drained(
        async () => (await openRevertNotices(surfaced.id)).length === 0,
      );

      const kept = await app
        .get<PullRequestMergesPort>(PULL_REQUEST_MERGES)
        .mergedAt(team.workspaceId, [PullRequestUrl.of(urlOf(162))]);
      expect(kept.size).toBe(1);
      await app.get(PullRequestSync).uninstalled(team.workspaceId);
      const left = await app
        .get<PullRequestMergesPort>(PULL_REQUEST_MERGES)
        .mergedAt(team.workspaceId, [PullRequestUrl.of(urlOf(162))]);
      expect(left.size).toBe(0);

      expect(await stateAfterSweep()).toMatchObject({
        state: 'fixing',
        fixRevert: null,
      });
      await storedAs({ state: 'resolved' });
      expect(await stateAfterSweep()).toMatchObject({
        state: 'resolved',
        fixRevert: null,
      });
      await storedAs({
        state: 'surfaced',
        routeKind: null,
        fixingSince: null,
        surfacedAt: new Date(ago(0.1)),
      });
      expect(await stateAfterSweep()).toMatchObject({
        state: 'surfaced',
        fixRevert: null,
      });
      expect((await linePatterns()).measures).toMatchObject({
        merged: 1,
        closed: 0,
      });
      expect(await openRevertNotices(surfaced.id)).toEqual([]);

      // The same sweep does name it when only the reverted pull request merged.
      taskMerged(fixTask, { 155: ago(1) });
      expect(await stateAfterSweep()).toMatchObject({
        state: 'surfaced',
        fixRevert: { number: 162, fixNumber: 155 },
      });
    } finally {
      clock.mockRestore();
    }
  });

  it('names the revert also when what a person said broke had opened the pattern first', async () => {
    const { surfaced, fixTask } = await patternWithMergedFix();
    const heard = {
      workspaceId: team.workspaceId,
      pullRequest: urlOf(155),
      revertedBy: urlOf(162),
      reason: REASON,
    };
    work.notes.set(`${fixTask.value}:1`, {
      position: 1,
      voice: 'person',
      author: UserId.of(team.owner.value),
      text: 'The migration test times out again since this merged',
      at: new Date(ago(0.9)),
      movedTo: null,
    });
    await app.get(RecordCorrections).noted(fixTask, 1, 'message');
    await grouped(fixTask);
    const cameBack = await patternIn(surfaced.id, 'surfaced');
    expect(cameBack).toMatchObject({ fixRevert: null });
    expect((await linePatterns()).measures).toMatchObject({
      merged: 1,
      closed: 0,
    });

    await app
      .get(RecordCorrections)
      .reverted({ ...heard, repository, at: new Date(ago(0.8)) });
    await grouped(fixTask);
    const members = await app
      .get<PatternRepository>(PATTERNS)
      .find(PatternId.of(surfaced.id));
    expect(
      members?.members
        .filter((each) => each.taskId.equals(fixTask))
        .map((each) => each.revert),
    ).toEqual([false, true]);

    for (let times = 0; times < 2; times += 1) {
      await app
        .get(FollowThrough)
        .reverted({ ...heard, recordedAt: new Date() });
    }

    expect(await patternIn(surfaced.id, 'surfaced')).toMatchObject({
      fixRevert: { number: 162, reason: REASON, fixNumber: 155 },
    });
    expect((await linePatterns()).measures).toMatchObject({
      filed: 1,
      merged: 0,
      closed: 1,
    });
    await drained(async () => (await openRevertNotices(surfaced.id)).length);
    expect(await openRevertNotices(surfaced.id)).toEqual([
      'The fix was reverted in #162',
    ]);
  });

  it('leaves a pattern dismissed that a person dismissed between the revert and the fix that landed again', async () => {
    const { surfaced, fixTask } = await patternWithMergedFix();
    await revertLanded(162, 155, ago(0.8));
    await drained(() => patternIn(surfaced.id, 'surfaced'));
    await served(app)
      .post(
        `/api/teams/${team.teamId.value}/maintenance/patterns/${surfaced.id}/dismiss`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200);

    taskMerged(fixTask, { 155: ago(1), 170: ago(0.5) });
    await app.get(FollowThrough).closed({
      workspaceId: team.workspaceId,
      pullRequest: urlOf(170),
      merged: true,
      closedAt: new Date(ago(0.5)),
      recordedAt: new Date(),
    });

    const [kept] = await db
      .select({ state: schema.pattern.state })
      .from(schema.pattern)
      .where(eq(schema.pattern.id, surfaced.id));
    expect(kept).toEqual({ state: 'dismissed' });
  });

  it('dismisses a pattern that a correction joins at the same moment, and tells its task once', async () => {
    const { surfaced, fixTask } = await patternWithOpenFix();
    const joining = randomUUID();
    const membersOf = () =>
      db
        .select({ correctionId: schema.patternMember.correctionId })
        .from(schema.patternMember)
        .where(eq(schema.patternMember.patternId, surfaced.id));
    const before = await membersOf();

    await writtenMeanwhile(
      db,
      async (tx) => {
        await tx
          .update(schema.pattern)
          .set({ version: sql`${schema.pattern.version} + 1` })
          .where(eq(schema.pattern.id, surfaced.id));
        await tx.insert(schema.patternMember).values({
          patternId: surfaced.id,
          correctionId: joining,
          taskId: randomUUID(),
          stationId: work.stationId.value,
          at: new Date(),
        });
      },
      'update "pattern" set%',
      async () =>
        served(app)
          .post(
            `/api/teams/${team.teamId.value}/maintenance/patterns/${surfaced.id}/dismiss`,
          )
          .set(TEST_USER_HEADER, team.owner.value)
          .expect(200),
    );

    expect(await patternIn(surfaced.id, 'dismissed')).toBeDefined();
    expect(new Set(await membersOf())).toEqual(
      new Set([...before, { correctionId: joining }]),
    );
    expect(work.told.filter(([taskId]) => taskId === fixTask.value)).toEqual([
      [fixTask.value, 'A person dismissed the pattern this task fixes.'],
    ]);
  });

  it('names the fix, counts the revert once and raises one notice, when the sweep finds the recorded revert before the event is followed', async () => {
    const { surfaced } = await patternWithMergedFix();
    await app.get(RecordCorrections).reverted({
      workspaceId: team.workspaceId,
      pullRequest: urlOf(155),
      repository,
      revertedBy: urlOf(162),
      reason: REASON,
      at: new Date(),
    });
    const clock = vi.spyOn(app.get<ClockPort>(CLOCK), 'now');

    try {
      await swept(clock, () => patternIn(surfaced.id, 'surfaced'));
      await app.get(FollowThrough).reverted({
        workspaceId: team.workspaceId,
        pullRequest: urlOf(155),
        revertedBy: urlOf(162),
        reason: REASON,
        recordedAt: new Date(),
      });

      // Read while the clock is ahead, as the events recorded now are due only then.
      const notices = await drained(async () => {
        const open = await db
          .select({ headline: schema.notice.headline })
          .from(schema.notice)
          .where(
            and(
              eq(
                schema.notice.link,
                `insights?tab=patterns&pattern=${surfaced.id}`,
              ),
              isNull(schema.notice.resolvedAt),
            ),
          );
        return open.some((each) => each.headline.includes('reverted')) && open;
      });
      expect(notices).toEqual([{ headline: 'The fix was reverted in #162' }]);
    } finally {
      clock.mockRestore();
    }

    const { measures, patterns } = await linePatterns();
    expect(measures).toMatchObject({ filed: 1, merged: 0, closed: 1 });
    expect(patterns.find((each) => each.id === surfaced.id)).toMatchObject({
      state: 'surfaced',
      fixRevert: {
        pullRequest: urlOf(162),
        number: 162,
        reason: REASON,
        fix: urlOf(155),
        fixNumber: 155,
      },
    });
  });

  it('finds with the sweep that the task landed the fix again, when the merge was never followed', async () => {
    const { surfaced, fixTask } = await patternWithMergedFix();
    await revertLanded(162, 155, ago(0.8));
    await drained(() => patternIn(surfaced.id, 'surfaced'));
    taskMerged(fixTask, { 155: ago(1), 170: ago(0.5) });
    const clock = vi.spyOn(app.get<ClockPort>(CLOCK), 'now');

    try {
      await swept(clock, () => patternIn(surfaced.id, 'fixing'));
    } finally {
      clock.mockRestore();
    }

    expect((await linePatterns()).measures).toMatchObject({
      filed: 1,
      merged: 1,
      closed: 0,
    });
  });
});
