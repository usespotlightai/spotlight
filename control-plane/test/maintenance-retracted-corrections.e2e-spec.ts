import { randomInt, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  GITHUB_WEBHOOKS,
  type GitHubWebhooksPort,
} from '@github/application/ports/github-webhooks.port';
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
import { CorrectionRetractions } from '@maintenance/application/services/correction-retractions.service';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import type { RepositoryPushes } from '@maintenance/domain/services/outside-cause';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { itemAt } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { insertReader } from './support/reader';
import * as schema from './support/schema';
import { type CreatedTeam, createTeam } from './support/team';
import { writtenMeanwhile } from './support/written-meanwhile';

const HOUR = 60 * 60 * 1000;

const GITHUB_NOW = Date.now();

const githubAgo = (hours: number) =>
  new Date(GITHUB_NOW - hours * HOUR).toISOString();

class FakeWork implements WorkPort {
  readonly tasks = new Map<string, CorrectedTask>();
  readonly completed = new Map<string, CompletedTask>();
  readonly notes = new Map<string, PersonNote>();
  readonly filedIds: TaskId[] = [];
  readonly pullRequests = new Map<string, TaskId>();
  runs: ProducingRun[] = [];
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

  // As the work context answers: the last run ordered before the time, by the server's clock.
  async agentRunBefore(_taskId: TaskId, at: Date) {
    const before = this.runs.filter(
      (each) => each.orderedAt.getTime() < at.getTime(),
    );

    return itemAt(before, before.length - 1) ?? null;
  }

  async producingRuns(): Promise<ProducingRun[]> {
    return this.runs;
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

  async note(): Promise<void> {}

  async mergedPullRequests() {
    return [];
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

// Whether the base moved, as GitHub answers it: it cannot say, unless a test answers for the pull request.
class FakePushesOnBase implements PushesOnBasePort {
  readonly answers = new Map<string, () => Promise<RepositoryPushes>>();

  async of(
    _workspaceId: unknown,
    pullRequests: readonly string[],
  ): Promise<readonly RepositoryPushes[]> {
    const answer = this.answers.get(pullRequests[0] ?? '');

    return [
      answer
        ? await answer()
        : { kind: 'unknown', repository: Repository.of(repository) },
    ];
  }

  async onBranch(): Promise<readonly RepositoryPushes[]> {
    return [];
  }
}

let app: INestApplication;
let db: DrizzleDatabase;
let team: CreatedTeam;
let work: FakeWork;
let lines: FakeLines;
let pushesOnBase: FakePushesOnBase;
let repository: string;
let installation: number;

const PULL_REQUEST_NUMBER = 720;

const urlOf = (number: number) =>
  `https://github.com/${repository}/pull/${number}`;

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

const ranAt = (
  id: string,
  stationId: StationId,
  hoursAgo: number,
  started: string,
  ended: string,
): ProducingRun => ({
  runId: RunId.of(id),
  lineId: work.lineId,
  stationId,
  orderedAt: new Date(Date.now() - hoursAgo * HOUR),
  heads: [{ folder: repository.split('/')[1] ?? '', started, ended }],
  changed: [],
  pullRequestWrites: [],
});

const pullRequestOf = (commitId: string) => ({
  number: PULL_REQUEST_NUMBER,
  html_url: urlOf(PULL_REQUEST_NUMBER),
  title: 'Add the stats endpoint',
  body: null,
  state: 'open',
  merged: false,
  user: { login: 'spotlight-agent', type: 'User' },
  head: { ref: 'stats', sha: commitId },
  created_at: githubAgo(3),
});

const dismissed = (reviewId: number) =>
  deliver('pull_request_review', {
    action: 'dismissed',
    pull_request: pullRequestOf('7c9f74bc'),
    review: {
      id: reviewId,
      state: 'dismissed',
      body: 'Add a test that fails without this change.',
      commit_id: '7c9f74bc',
      author_association: 'MEMBER',
      user: { login: 'ada', type: 'User' },
      submitted_at: githubAgo(1),
    },
  });

const reviewed = (reviewId: number, commitId: string) =>
  deliver('pull_request_review', {
    action: 'submitted',
    pull_request: pullRequestOf(commitId),
    review: {
      id: reviewId,
      state: 'changes_requested',
      body: 'Add a test that fails without this change.',
      commit_id: commitId,
      author_association: 'MEMBER',
      user: { login: 'ada', type: 'User' },
      submitted_at: githubAgo(1),
    },
  });

const build = StationId.of(randomUUID());
const codeReview = StationId.of(randomUUID());

beforeAll(async () => {
  work = new FakeWork();
  lines = new FakeLines();
  pushesOnBase = new FakePushesOnBase();
  app = await openApp((module) =>
    module
      .overrideProvider(WORK)
      .useValue(work)
      .overrideProvider(LINES)
      .useValue(lines)
      .overrideProvider(PUSHES_ON_BASE)
      .useValue(pushesOnBase),
  );
  db = app.get(DRIZZLE);
});

beforeEach(async () => {
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `retracted-${randomUUID().slice(0, 8)}`,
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
  const station = (id: StationId, name: string) => ({
    id,
    name,
    prompt: null,
    delivers: 'itself' as const,
    deliveryNote: null,
  });
  work.lineId = team.line.id;
  work.stationId = build;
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
    station: station(build, 'Build'),
    stations: [station(build, 'Build'), station(codeReview, 'Code Review')],
    source: null,
  };
  const task = TaskId.of(randomUUID());
  work.tasks.set(task.value, {
    id: task,
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    lineId: team.line.id,
    title: 'Add the stats endpoint',
    finishedAt: null,
    pullRequests: [
      { url: urlOf(PULL_REQUEST_NUMBER), merged: false, closed: false },
    ],
  });
  work.pullRequests.set(urlOf(PULL_REQUEST_NUMBER), task);
  work.runs = [
    ranAt(`build-${task.value}`, build, 2, 'aaa1111', '7c9f74bc'),
    ranAt(`review-${task.value}`, codeReview, 1, '7c9f74bc', '7c9f74bc'),
  ];
});

afterAll(async () => {
  await app.close();
});

const correctionsOf = (key: string) =>
  db.select().from(schema.correction).where(eq(schema.correction.key, key));

interface TaskCorrectionBody {
  readonly id: string;
  readonly retracted: boolean;
}

// The task of this test's team, set up last.
const taskOf = () => {
  const tasks = [...work.tasks.keys()];
  return itemAt(tasks, tasks.length - 1) ?? '';
};

const listed = async (): Promise<readonly TaskCorrectionBody[]> =>
  bodyOf<TaskCorrectionBody[]>(
    await served(app)
      .get(`/api/teams/${team.teamId.value}/tasks/${taskOf()}/corrections`)
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  );

const retraction = (
  method: 'put' | 'delete',
  correctionId: string,
  person = team.owner.value,
) =>
  served(app)
    [method](
      `/api/teams/${team.teamId.value}/corrections/${correctionId}/retraction`,
    )
    .set(TEST_USER_HEADER, person);

const queuedFor = (correctionId: string) =>
  db
    .select()
    .from(schema.causeUnreadCorrection)
    .where(eq(schema.causeUnreadCorrection.correctionId, correctionId));

// Nothing asks for the cause any more. The job that reads causes takes a known one off the queue as soon as it runs, or later when it rests the correction, so the row may be gone or still there.
const causeSettled = async (correctionId: string): Promise<void> => {
  for (const each of await queuedFor(correctionId)) {
    expect(each).toMatchObject({ found: 'retracted' });
  }
};

const recordedFor = async (reviewId: number) => {
  await reviewed(reviewId, '7c9f74bc');

  return drained(async () =>
    itemAt(await correctionsOf(`review:${reviewId}`), 0),
  );
};

// A pattern of the correction and another one, which keeps it alive.
const inPattern = async (
  recorded: typeof schema.correction.$inferSelect,
): Promise<{ id: PatternId; other: CorrectionId }> => {
  const id = PatternId.of(randomUUID());
  const other = CorrectionId.of(randomUUID());
  const memberOf = (correctionId: CorrectionId) => ({
    correctionId,
    taskId: TaskId.of(recorded.taskId),
    stationId: build,
    at: recorded.at,
    by: 'person' as const,
    revert: false,
  });
  await app.get<PatternRepository>(PATTERNS).add(
    Pattern.ofCorrection({
      id,
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      lineId: team.line.id,
      key: 'change-without-test',
      summary: 'Changes are handed over without a test.',
      type: 'station',
      member: memberOf(CorrectionId.of(recorded.id)),
      surfaces: false,
    }).joined(memberOf(other), false),
  );

  return { id, other };
};

// The migrations that replay the dismissals stored before R11-P3-23, in their order.
const REPLAYS = [
  '20261212031929_r11_replay_dismissed_reviews.sql',
  '20261212052535_r11_replay_dismissals_as_integration_events.sql',
];

const replayed = async (between: () => Promise<unknown>): Promise<void> => {
  for (const [at, file] of REPLAYS.entries()) {
    if (at === 1) {
      await between();
    }
    await db.execute(
      sql.raw(await readFile(join(__dirname, '..', 'drizzle', file), 'utf8')),
    );
  }
};

// As retention does a week on: the first replay's events, which nobody hears, are gone.
const sweptFirstReplay = () =>
  db
    .delete(schema.eventOutbox)
    .where(eq(schema.eventOutbox.kind, 'pull-request.review-dismissed'));

describe('a send-back the team made by mistake (R11-P3-23)', () => {
  it.each([
    ['at once', async () => undefined],
    ['after retention swept the first replay', sweptFirstReplay],
  ])(
    'is retracted by the replay of a dismissal stored before its rule shipped, run %s',
    async (_, between) => {
      const reviewId = randomInt(1, 1_000_000_000);
      const recorded = await recordedFor(reviewId);

      // As on a deployment before R11-P3-23: the pull request kept the dismissal, and nothing retracted the correction.
      await db
        .update(schema.githubPullRequest)
        .set({ dismissedReviews: [reviewId] })
        .where(
          and(
            eq(schema.githubPullRequest.workspaceId, team.workspaceId.value),
            eq(schema.githubPullRequest.url, urlOf(PULL_REQUEST_NUMBER)),
          ),
        );
      await replayed(between);

      const [retracted] = await drained(async () => {
        const found = await correctionsOf(recorded.key);
        return found[0]?.outsideCause === 'retracted' && found;
      });
      expect(retracted).toMatchObject({ verdict: 'none', retractedBy: null });
    },
  );

  it('is retracted when its review is dismissed on GitHub', async () => {
    const reviewId = randomInt(1, 1_000_000_000);
    const recorded = await recordedFor(reviewId);

    expect(recorded.outsideCause).toBeNull();
    expect(await listed()).toEqual([
      expect.objectContaining({ id: recorded.id, retracted: false }),
    ]);

    await dismissed(reviewId);

    const [retracted] = await drained(async () => {
      const found = await correctionsOf(`review:${reviewId}`);
      return found[0]?.outsideCause === 'retracted' && found;
    });
    expect(retracted).toMatchObject({ verdict: 'none', retractedBy: null });
    expect(retracted.retractedAt).toBeInstanceOf(Date);
    await causeSettled(recorded.id);
    expect(await listed()).toEqual([
      expect.objectContaining({ id: recorded.id, retracted: true }),
    ]);
  });

  it('can be retracted by a person in Spotlight, and the retraction undone', async () => {
    const recorded = await recordedFor(randomInt(1, 1_000_000_000));

    expect(
      bodyOf<TaskCorrectionBody>(
        await retraction('put', recorded.id).expect(200),
      ),
    ).toMatchObject({ id: recorded.id, retracted: true });
    await causeSettled(recorded.id);

    expect(
      bodyOf<TaskCorrectionBody>(
        await retraction('delete', recorded.id).expect(200),
      ),
    ).toMatchObject({ id: recorded.id, retracted: false });

    const [restored] = await correctionsOf(recorded.key);
    expect(restored).toMatchObject({
      outsideCause: null,
      retractedBy: team.owner.value,
      restoredBy: team.owner.value,
    });
    // Counting again, a person's review is read once more for whether the base moved under it (R11-P3-30).
    expect(await queuedFor(recorded.id)).toEqual([
      expect.objectContaining({ found: null }),
    ]);
  });

  it.each([
    ['put', true],
    ['delete', false],
  ] as const)(
    'is changed once by a person (%s) while Spotlight writes it at the same moment',
    async (method, retracted) => {
      const recorded = await recordedFor(randomInt(1, 1_000_000_000));

      if (!retracted) {
        await retraction('put', recorded.id).expect(200);
      }

      const [before] = await correctionsOf(recorded.key);
      const answered = await writtenMeanwhile(
        db,
        (tx) =>
          tx
            .update(schema.correction)
            .set({ version: sql`${schema.correction.version} + 1` })
            .where(eq(schema.correction.id, recorded.id)),
        'update "correction" set%',
        async () => retraction(method, recorded.id).expect(200),
      );
      const [after] = await correctionsOf(recorded.key);

      expect(bodyOf<TaskCorrectionBody>(answered)).toMatchObject({
        id: recorded.id,
        retracted,
      });
      expect(after).toMatchObject({
        outsideCause: retracted ? 'retracted' : null,
        // The other writer’s, and the person’s one.
        version: before.version + 2,
      });
    },
  );

  it.each<[string, (repository: Repository) => RepositoryPushes]>([
    [
      'that the base did not move',
      (of) => ({
        kind: 'read',
        repository: of,
        pushes: [{ head: '7c9f74bc', baseMoved: false }],
      }),
    ],
    [
      'that the base moved',
      (of) => ({
        kind: 'read',
        repository: of,
        pushes: [{ head: '7c9f74bc', baseMoved: true }],
      }),
    ],
    [
      'that Spotlight may not read the repository',
      (of) => ({ kind: 'refused', repository: of }),
    ],
    ['that it cannot say', (of) => ({ kind: 'unknown', repository: of })],
  ])(
    'leaves its pattern when it is retracted before GitHub answers %s',
    async (_, answer) => {
      const patterns = app.get<PatternRepository>(PATTERNS);
      let isAsked = false;
      let release = (): void => undefined;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const asked = Repository.of(repository);
      pushesOnBase.answers.set(urlOf(PULL_REQUEST_NUMBER), async () => {
        isAsked = true;
        await released;
        return answer(asked);
      });

      try {
        const recorded = await recordedFor(randomInt(1, 1_000_000_000));
        const { id, other } = await inPattern(recorded);

        await eventually(async () => isAsked);
        await retraction('put', recorded.id).expect(200);
        release();

        await eventually(
          async () => (await queuedFor(recorded.id)).length === 0,
        );
        expect(
          present(await patterns.find(id)).members.map(
            (each) => each.correctionId,
          ),
        ).toEqual([other]);
        expect(itemAt(await correctionsOf(recorded.key), 0)).toMatchObject({
          outsideCause: 'retracted',
          retractedBy: team.owner.value,
        });
      } finally {
        release();
        pushesOnBase.answers.clear();
      }
    },
  );

  it('is retracted when its review was dismissed before Spotlight recorded the review', async () => {
    const reviewId = randomInt(1, 1_000_000_000);

    await dismissed(reviewId);
    await reviewed(reviewId, '7c9f74bc');

    const [retracted] = await drained(async () => {
      const found = await correctionsOf(`review:${reviewId}`);
      return found[0]?.outsideCause === 'retracted' && found;
    });
    expect(retracted).toMatchObject({ verdict: 'none', retractedBy: null });
  });

  it('keeps counting once a team member undid its retraction, though GitHub delivers the dismissal again', async () => {
    const reviewId = randomInt(1, 1_000_000_000);
    const recorded = await recordedFor(reviewId);

    await retraction('put', recorded.id).expect(200);
    await retraction('delete', recorded.id).expect(200);
    await app
      .get(CorrectionRetractions)
      .reviewDismissed(team.workspaceId, reviewId);

    const [kept] = await correctionsOf(recorded.key);
    expect(kept).toMatchObject({
      outsideCause: null,
      restoredBy: team.owner.value,
    });
  });

  it('is refused to a person who only reads the workspace, who is told who can', async () => {
    const recorded = await recordedFor(randomInt(1, 1_000_000_000));
    const reader = await insertReader(db, team.workspaceId);

    expect(
      bodyOf<readonly { readonly mayChange: boolean }[]>(
        await served(app)
          .get(`/api/teams/${team.teamId.value}/tasks/${taskOf()}/corrections`)
          .set(TEST_USER_HEADER, reader)
          .expect(200),
      ),
    ).toEqual([expect.objectContaining({ mayChange: false })]);

    for (const method of ['put', 'delete'] as const) {
      const refused = await retraction(method, recorded.id, reader).expect(403);

      expect(JSON.stringify(refused.body)).toContain(
        'Only members of the team and workspace admins can retract or restore its corrections.',
      );
    }
    expect(await listed()).toEqual([
      expect.objectContaining({ id: recorded.id, retracted: false }),
    ]);
  });

  it('is not found for a person outside the team', async () => {
    const recorded = await recordedFor(randomInt(1, 1_000_000_000));

    await served(app)
      .put(
        `/api/teams/${team.teamId.value}/corrections/${recorded.id}/retraction`,
      )
      .set(TEST_USER_HEADER, randomUUID())
      .expect(404);
  });
});
