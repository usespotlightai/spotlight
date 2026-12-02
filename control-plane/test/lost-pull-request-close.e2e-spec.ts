import { randomInt, randomUUID } from 'node:crypto';

import {
  GITHUB_WEBHOOKS,
  type GitHubWebhooksPort,
} from '@github/application/ports/github-webhooks.port';
import { GitHubWebhookProvider } from '@integrations/infrastructure/webhooks/github.webhook-provider';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { LineRepositoryConfig } from '@lines/domain/value-objects/line-repository-config.vo';
import { DrizzleLineRepository } from '@lines/infrastructure/persistence/drizzle/repositories/line.repository';
import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { PULL_REQUEST_CLOSED } from '@shared-kernel/application/integration-events/pull-request-closed.integration-event';
import { TASK_MOVED } from '@shared-kernel/application/integration-events/task-moved.integration-event';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineRole } from '@shared-kernel/domain/value-objects/line-role.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import {
  HAPPENING_REACTIONS,
  type HappeningReactionsPort,
} from '@work/application/ports/happening-reactions.port';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import { eventually } from './support/eventually';
import { deleteRunnersOf } from './support/runners';
import * as schema from './support/schema';
import { mapOf, projectStations } from './support/stations';
import { createTeam } from './support/team';

const HOUR = 60 * 60 * 1000;
const NOW = Date.now();
const INSTALLATION = randomInt(1_000_000, 9_000_000);
const NUMBER = 66;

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

const MERGED = {
  state: 'closed',
  merged: true,
  merged_at: ago(1),
  closed_at: ago(1),
  merge_commit_sha: 'c'.repeat(40),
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

const outboxed = async (kind: string, field: string, value: string) =>
  (
    await db
      .select({ id: schema.eventOutbox.id })
      .from(schema.eventOutbox)
      .where(
        and(
          eq(schema.eventOutbox.kind, kind),
          sql`${schema.eventOutbox.payload} ->> ${field} = ${value}`,
        ),
      )
  ).length;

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
  app = await openApp();
  db = app.get(DRIZZLE);
  tasks = app.get(DrizzleTaskRepository);
  team = await createTeam(db, tasks, `lost-close-${randomUUID().slice(0, 8)}`);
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

describe('a merge whose webhook GitHub lost (e2e)', () => {
  it('completes the task once, when a review on the merged pull request shows the merge, and not again when the lost webhook comes after all', async () => {
    // A run opened the pull request of the task, which now waits on its review.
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
    const github = app.get<GitHubWebhooksPort>(GITHUB_WEBHOOKS);

    await github.receive(
      delivered('pull_request', { action: 'opened', pull_request: pull() }),
    );

    // GitHub merges the pull request, and the webhook of the merge never comes. A review on it does.
    await github.receive(
      delivered('pull_request_review', {
        action: 'submitted',
        pull_request: pull({ ...MERGED, updated_at: ago(0.5) }),
        review: {
          id: randomInt(1, 1_000_000),
          state: 'commented',
          body: 'Late, but fine.',
          user: { login: 'bob', type: 'User' },
          submitted_at: ago(0.5),
        },
      }),
    );

    const completed = await drained(async () => {
      const now = await found(task.id);

      return now.stationId.equals(stationKeyed('completed').id) ? now : null;
    });

    expect(completed.finished).toBe(true);
    expect(await outboxed(PULL_REQUEST_CLOSED, 'pullRequest', urlOf())).toBe(1);
    expect(await outboxed(TASK_MOVED, 'taskId', task.id.value)).toBe(1);

    // The lost webhook comes after all: GitHub reads it as the same close, and the line reacts to it no more.
    const late = delivered('pull_request', {
      action: 'closed',
      pull_request: pull({ ...MERGED, updated_at: ago(1) }),
    });

    await github.receive(late);
    await app
      .get<HappeningReactionsPort>(HAPPENING_REACTIONS)
      .react(
        team.workspaceId,
        team.teamId,
        (await app.get(GitHubWebhookProvider).read(late)).happenings,
        randomUUID(),
      );
    await app.get(EventDelivery).drain(2_000);

    expect(await outboxed(PULL_REQUEST_CLOSED, 'pullRequest', urlOf())).toBe(1);
    expect(await outboxed(TASK_MOVED, 'taskId', task.id.value)).toBe(1);
    const after = await found(task.id);

    expect(after.stationId).toEqual(stationKeyed('completed').id);
    expect(after.version).toBe(completed.version);
  });
});
