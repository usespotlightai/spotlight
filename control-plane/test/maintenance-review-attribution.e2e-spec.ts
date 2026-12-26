import { randomInt, randomUUID } from 'node:crypto';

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
import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { itemAt } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { type CreatedTeam, createTeam } from './support/team';

const HOUR = 60 * 60 * 1000;

// The server's clock runs ahead of GitHub's, as on a stack whose clock was moved on.
const GITHUB_NOW = Date.now() - 48 * HOUR;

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

  async dismissals(): Promise<readonly Date[]> {
    return [];
  }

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

let app: INestApplication;
let db: DrizzleDatabase;
let team: CreatedTeam;
let work: FakeWork;
let lines: FakeLines;
let repository: string;
let installation: number;

const PULL_REQUEST_NUMBER = 605;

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

const reviewed = (reviewId: number, commitId: string) =>
  deliver('pull_request_review', {
    action: 'submitted',
    pull_request: {
      number: PULL_REQUEST_NUMBER,
      html_url: urlOf(PULL_REQUEST_NUMBER),
      title: 'Add the stats endpoint',
      body: null,
      state: 'open',
      merged: false,
      user: { login: 'spotlight-agent', type: 'User' },
      head: { ref: 'stats', sha: commitId },
      created_at: githubAgo(3),
    },
    review: {
      id: reviewId,
      state: 'changes_requested',
      body: 'Add a CHANGELOG.md line under Unreleased for this change.',
      commit_id: commitId,
      author_association: 'MEMBER',
      user: { login: 'ada', type: 'User' },
      submitted_at: githubAgo(1),
    },
  });

interface LineBody {
  readonly withoutRun: number;
}

const linePatterns = async (): Promise<LineBody> =>
  bodyOf<LineBody>(
    await served(app)
      .get(
        `/api/teams/${team.teamId.value}/lines/${team.line.id.value}/maintenance/patterns`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  );

const build = StationId.of(randomUUID());
const codeReview = StationId.of(randomUUID());

beforeAll(async () => {
  work = new FakeWork();
  lines = new FakeLines();
  app = await openApp((module) =>
    module
      .overrideProvider(WORK)
      .useValue(work)
      .overrideProvider(LINES)
      .useValue(lines),
  );
  db = app.get(DRIZZLE);
});

beforeEach(async () => {
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `attribution-${randomUUID().slice(0, 8)}`,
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
    pullRequests: [
      { url: urlOf(PULL_REQUEST_NUMBER), merged: false, closed: false },
    ],
  });
  work.pullRequests.set(urlOf(PULL_REQUEST_NUMBER), task);
  // Both runs are stamped after GitHub's time for the review.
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

const withoutRunOf = (key: string) =>
  db
    .select()
    .from(schema.correctionWithoutRun)
    .where(eq(schema.correctionWithoutRun.key, key));

describe('a person’s review when the server’s clock runs ahead of GitHub’s (R11-P3-3)', () => {
  it('is recorded against the run that made the reviewed commit', async () => {
    const reviewId = randomInt(1, 1_000_000_000);

    await reviewed(reviewId, '7c9f74bc');

    const [recorded] = await drained(async () => {
      const found = await correctionsOf(`review:${reviewId}`);
      return found.length > 0 && found;
    });
    expect(recorded).toMatchObject({
      source: 'review-comment',
      runId: itemAt(work.runs, 0)?.runId.value,
      stationId: build.value,
      reviewedHead: '7c9f74bc',
    });
    expect(await withoutRunOf(`review:${reviewId}`)).toEqual([]);
  });

  it('is kept with why, and counted on the line, when no run made the reviewed commit', async () => {
    const reviewId = randomInt(1, 1_000_000_000);

    await reviewed(reviewId, 'fff9999');

    const [kept] = await drained(async () => {
      const found = await withoutRunOf(`review:${reviewId}`);
      return found.length > 0 && found;
    });
    expect(kept).toMatchObject({
      source: 'review-comment',
      reason: 'unknown-commit',
      reviewedHead: 'fff9999',
    });
    expect(await correctionsOf(`review:${reviewId}`)).toEqual([]);
    expect((await linePatterns()).withoutRun).toBe(1);
  });
});
