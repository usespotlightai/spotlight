import { randomInt, randomUUID } from 'node:crypto';

import {
  BRANCH_ACTIVITY,
  type BranchActivityPort,
} from '@github/application/ports/branch-activity.port';
import {
  GITHUB_WEBHOOKS,
  type GitHubWebhooksPort,
} from '@github/application/ports/github-webhooks.port';
import {
  PULL_REQUESTS,
  type PullRequestMergeabilityDto,
  type PullRequestPort,
} from '@github/application/ports/pull-request.port';
import { PullRequestMergeability } from '@github/application/services/pull-request-mergeability.service';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { LineRepositoryConfig } from '@lines/domain/value-objects/line-repository-config.vo';
import { DrizzleLineRepository } from '@lines/infrastructure/persistence/drizzle/repositories/line.repository';
import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineRole } from '@shared-kernel/domain/value-objects/line-role.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openApp } from './support/app';
import { eventually } from './support/eventually';
import { deleteRunnersOf } from './support/runners';
import * as schema from './support/schema';
import { mapOf, projectStations } from './support/stations';
import { createTeam } from './support/team';

const HOUR = 60 * 60 * 1000;
const NOW = Date.now();
const INSTALLATION = randomInt(1_000_000, 9_000_000);
const NUMBER = 67;

const ago = (hours: number) => new Date(NOW - hours * HOUR).toISOString();

let app: INestApplication;
let db: DrizzleDatabase;
let tasks: DrizzleTaskRepository;
let team: Awaited<ReturnType<typeof createTeam>>;
let line: LineMap;
let repository: string;

const urlOf = () => `https://github.com/${repository}/pull/${NUMBER}`;

const pull = (over: Record<string, unknown> = {}) => ({
  id: 6606,
  number: NUMBER,
  html_url: urlOf(),
  title: 'Add a theme selector',
  body: null,
  state: 'open',
  merged: false,
  user: { login: 'ada', type: 'User' },
  head: { ref: 'spotlight/theme-selector' },
  created_at: ago(3),
  updated_at: ago(3),
  additions: 10,
  deletions: 2,
  changed_files: 1,
  ...over,
});

let answer: PullRequestMergeabilityDto = {
  state: 'open',
  mergeable: null,
  branch: 'spotlight/theme-selector',
  base: 'main',
  head: 'h1',
};
const mergeabilityOf = vi.fn<PullRequestPort['mergeabilityOf']>(
  async () => answer,
);

// GitHub's order of pushes: the branch took h1 after main's m1. A test that moves main adds m2, which changes the head's file.
const MAIN = [{ id: 10, after: 'm1', at: new Date(NOW - 4 * HOUR) }];
let mainPushes = MAIN;
const activity: BranchActivityPort = {
  pushesTo: async (_workspace, _repository, branch) =>
    branch === 'main'
      ? mainPushes
      : [{ id: 20, after: 'h1', at: new Date(NOW - 3 * HOUR) }],
  compared: async () => ({ mergeBase: null, changed: ['src/theme.ts'] }),
};

const delivered = (event: string, body: Record<string, unknown>) => ({
  headers: { 'x-github-event': event },
  body: {
    installation: { id: INSTALLATION },
    repository: { full_name: repository },
    ...body,
  },
  raw: null,
});

const stationKeyed = (key: string) => {
  const station = line.stationKeyed(StationKey.of(key));

  if (!station) {
    throw new Error(`the Delivery line has no ${key} station`);
  }

  return station;
};

const conflictsSaid = async () =>
  (
    await db
      .select({ id: schema.eventOutbox.id })
      .from(schema.eventOutbox)
      .where(
        and(
          eq(schema.eventOutbox.kind, 'pull-request.conflicted'),
          sql`${schema.eventOutbox.payload}::text like ${`%${urlOf()}%`}`,
        ),
      )
  ).length;

const baseMovedConflictsOf = async (url: string) =>
  (
    await db
      .select({ times: schema.pullRequestRecord.baseMovedConflicts })
      .from(schema.pullRequestRecord)
      .where(eq(schema.pullRequestRecord.pullRequest, url))
  ).flatMap((each) => each.times);

const drained = <T>(check: () => Promise<T | null | undefined | false>) =>
  eventually(async () => {
    await app.get(EventDelivery).drain(2_000);
    return check();
  }, 60_000);

const found = async (id: TaskId): Promise<Task> => {
  const task = await tasks.find(id);

  if (!task) {
    throw new Error(`task ${id.value} is gone`);
  }

  return task;
};

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(PULL_REQUESTS)
      .useValue({ mergeabilityOf })
      .overrideProvider(BRANCH_ACTIVITY)
      .useValue(activity),
  );
  db = app.get(DRIZZLE);
  tasks = app.get(DrizzleTaskRepository);
  team = await createTeam(
    db,
    tasks,
    `born-conflicting-${randomUUID().slice(0, 8)}`,
  );
  repository = `acme/widgets-${randomUUID().slice(0, 8)}`;

  const delivery = BUILT_IN_LINES.find(
    (each) => each.role?.equals(LineRole.DELIVERY) === true,
  );

  if (!delivery) {
    throw new Error('Spotlight ships no delivery line');
  }

  const created = Line.create({
    by: changeActorIn(),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    line: {
      ...delivery,
      repositories: [LineRepositoryConfig.of(Repository.of(repository))],
    },
    harness: HarnessId.of('claude-code'),
    newId: () => randomUUID(),
  });
  await app.get(DrizzleLineRepository).add(created);
  await projectStations(
    db,
    created.stations.map((each) => each.id.value),
  );
  line = mapOf(created);

  await db.insert(schema.githubConnection).values({
    workspaceId: team.workspaceId.value,
    installationId: String(INSTALLATION),
    version: 1,
  });
}, 60_000);

afterAll(async () => {
  await deleteRunnersOf(db, team.workspaceId.value);
  await app.close();
});

describe('a pull request born conflicting with its base (e2e)', () => {
  it('sends its task back to implementation once GitHub has computed that it conflicts, and says so once', async () => {
    // A run opened the pull request of the task from a stale cut of main, and the task now waits on its review.
    const task = Task.add({
      line,
      at: stationKeyed('code-review').id,
      title: TaskTitle.of('Add a theme selector'),
      rank: TaskRank.of('i'),
      now: new Date(NOW - 3 * HOUR),
      newId: () => randomUUID(),
    }).recordBranchPullRequest(
      { url: PullRequestUrl.of(urlOf()), open: true },
      new Date(NOW - 3 * HOUR),
      line,
    );
    await tasks.add(task);

    await app
      .get<GitHubWebhooksPort>(GITHUB_WEBHOOKS)
      .receive(
        delivered('pull_request', { action: 'opened', pull_request: pull() }),
      );
    await app.get(EventDelivery).drain(2_000);

    // GitHub still computes whether it merges: the task stays where it is, and the read comes again later.
    const mergeability = app.get(PullRequestMergeability);

    await mergeability.readDue();
    await app.get(EventDelivery).drain(2_000);
    expect(mergeabilityOf).toHaveBeenCalledTimes(1);
    expect((await found(task.id)).stationId).toEqual(
      stationKeyed('code-review').id,
    );

    await db
      .update(schema.githubPullRequest)
      .set({ mergeabilityDueAt: new Date(NOW - HOUR) })
      .where(eq(schema.githubPullRequest.url, urlOf()));
    answer = { ...answer, mergeable: false };
    await mergeability.readDue();

    const sentBack = await drained(async () => {
      const now = await found(task.id);

      return now.stationId.equals(stationKeyed('implementation').id)
        ? now
        : null;
    });

    expect(sentBack.finished).toBe(false);
    expect(await conflictsSaid()).toBe(1);

    // Nothing is due any more, so it is not read nor said again.
    await mergeability.readDue();
    expect(mergeabilityOf).toHaveBeenCalledTimes(2);
    expect(await conflictsSaid()).toBe(1);
    // Main took no work after the head was pushed, so it conflicted as pushed: the run's own, and Insights keeps no outside cause for it.
    expect(await baseMovedConflictsOf(urlOf())).toEqual([]);
  });

  it('tells Insights its task’s pull request conflicted because main took work after the head was pushed', async () => {
    const number = NUMBER + 1;
    const url = `https://github.com/${repository}/pull/${number}`;
    const github = app.get<GitHubWebhooksPort>(GITHUB_WEBHOOKS);
    const mergeability = app.get(PullRequestMergeability);

    await tasks.add(
      Task.add({
        line,
        at: stationKeyed('code-review').id,
        title: TaskTitle.of('Add a font picker'),
        rank: TaskRank.of('j'),
        now: new Date(NOW - 3 * HOUR),
        newId: () => randomUUID(),
      }).recordBranchPullRequest(
        { url: PullRequestUrl.of(url), open: true },
        new Date(NOW - 3 * HOUR),
        line,
      ),
    );
    await app.get(EventDelivery).drain(2_000);
    answer = { ...answer, mergeable: true };
    await github.receive(
      delivered('pull_request', {
        action: 'opened',
        pull_request: pull({ id: 6607, number, html_url: url }),
      }),
    );
    await mergeability.readDue();

    mainPushes = [
      ...MAIN,
      { id: 30, after: 'm2', at: new Date(NOW - 2 * HOUR) },
    ];
    await github.receive(
      delivered('push', {
        ref: 'refs/heads/main',
        repository: { full_name: repository, default_branch: 'main' },
      }),
    );
    answer = { ...answer, mergeable: false };
    await mergeability.readDue();

    const kept = await drained(async () => {
      const times = await baseMovedConflictsOf(url);

      return times.length > 0 ? times : null;
    });

    expect(kept).toHaveLength(1);
  });
});
