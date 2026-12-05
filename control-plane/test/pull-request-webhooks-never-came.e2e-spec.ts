import { randomInt, randomUUID } from 'node:crypto';

import {
  GITHUB_WEBHOOKS,
  type GitHubWebhooksPort,
} from '@github/application/ports/github-webhooks.port';
import {
  PULL_REQUESTS,
  type PullRequestPort,
} from '@github/application/ports/pull-request.port';
import { pullRequestSnapshotOf } from '@github/infrastructure/webhooks/github-webhook.parser';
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
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineRole } from '@shared-kernel/domain/value-objects/line-role.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { ReconcileTaskPullRequests } from '@work/application/services/reconcile-task-pull-requests.service';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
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
const MERGE_COMMIT = 'e'.repeat(40);

const ago = (hours: number) => new Date(NOW - hours * HOUR).toISOString();

let app: INestApplication;
let db: DrizzleDatabase;
let tasks: DrizzleTaskRepository;
let team: Awaited<ReturnType<typeof createTeam>>;
let line: LineMap;
let repository: string;
// GitHub's pull requests, by number, as its REST answers them; Spotlight receives no webhook for any of them.
const onGitHub = new Map<
  number,
  ReturnType<typeof pull> & Record<string, unknown>
>();
let asked = 0;

const urlOf = (number: number) =>
  `https://github.com/${repository}/pull/${number}`;

const pull = (number: number, branch: string) => ({
  id: 5200 + number,
  number,
  html_url: urlOf(number),
  title: 'Send Content-Language on GET /action-items',
  body: null,
  state: 'open',
  merged: false,
  user: { login: 'usespotlightai-dev[bot]', type: 'Bot' },
  head: { ref: branch },
  base: { repo: { full_name: repository } },
  created_at: ago(2),
  updated_at: ago(2),
});

const mergedNow = (number: number) => {
  const open = onGitHub.get(number);

  if (!open) {
    throw new Error(`GitHub has no #${number}`);
  }

  onGitHub.set(number, {
    ...open,
    state: 'closed',
    merged: true,
    merged_at: ago(1),
    closed_at: ago(1),
    updated_at: ago(1),
    merge_commit_sha: MERGE_COMMIT,
  });
};

const snapshotOn = (number: number) => {
  const found = onGitHub.get(number);

  return found ? pullRequestSnapshotOf(found) : null;
};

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
      .select({ payload: schema.eventOutbox.payload })
      .from(schema.eventOutbox)
      .where(
        and(
          eq(schema.eventOutbox.kind, kind),
          sql`${schema.eventOutbox.payload} ->> ${field} = ${value}`,
        ),
      )
  ).map((each) => each.payload);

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

const completedTask = (id: TaskId) =>
  drained(async () => {
    const now = await found(id);

    return now.stationId.equals(stationKeyed('completed').id) ? now : null;
  });

const recorded = async (number: number) =>
  firstOf(
    await db
      .select({ state: schema.pullRequestRecord.state })
      .from(schema.pullRequestRecord)
      .where(eq(schema.pullRequestRecord.pullRequest, urlOf(number))),
  )?.state ?? null;

const atCodeReview = (title: string) =>
  Task.add({
    line,
    at: stationKeyed('code-review').id,
    title: TaskTitle.of(title),
    rank: TaskRank.of('i'),
    now: new Date(NOW - 3 * HOUR),
    newId: () => randomUUID(),
  });

beforeAll(async () => {
  app = await openApp((module) =>
    module.overrideProvider(PULL_REQUESTS).useValue(
      partial<PullRequestPort>({
        snapshotOf: async (at) => {
          asked += 1;
          return snapshotOn(at.number);
        },
        newestFromBranch: async (_workspace, _repository, branch) => {
          asked += 1;
          const newest = firstOf(
            [...onGitHub.values()].filter((each) => each.head.ref === branch),
          );

          return newest === undefined ? null : pullRequestSnapshotOf(newest);
        },
      }),
    ),
  );
  db = app.get(DRIZZLE);
  tasks = app.get(DrizzleTaskRepository);
  team = await createTeam(db, tasks, `no-webhooks-${randomUUID().slice(0, 8)}`);
  repository = `acme/tidepool-${randomUUID().slice(0, 8)}`;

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

describe('a pull request none of whose webhooks came (e2e)', () => {
  it('takes in the pull request a task opened, then its merge, completes the task once, and ignores the webhook that comes late', async () => {
    // The Code Review run opened #524 through Spotlight and finished the task; GitHub sent neither its opened nor its closed webhook.
    const number = 524;
    const run = RunId.of(randomUUID());
    const added = atCodeReview('Send Content-Language');
    const task = added
      .recordBranchPullRequest(
        { url: PullRequestUrl.of(urlOf(number)), open: true },
        new Date(NOW - 2 * HOUR),
        line,
      )
      .assignRun(run, line)
      .finishHere(run, line, {
        line: null,
        body: TaskNoteBody.of('Reviewed; ready to merge.'),
        at: new Date(NOW - 2 * HOUR),
        voice: Voice.station(run),
      });
    await tasks.add(task);
    onGitHub.set(number, pull(number, added.branch.value));
    const reconciling = app.get(ReconcileTaskPullRequests);

    // GitHub has it open: Spotlight takes it in, as its opened webhook would have.
    expect(await reconciling.reconcile()).toBe(1);
    expect(await drained(async () => (await recorded(number)) === 'open')).toBe(
      true,
    );
    expect((await found(task.id)).stationId).toEqual(task.stationId);

    mergedNow(number);
    expect(await reconciling.reconcile()).toBe(1);

    const completed = await completedTask(task.id);

    expect(
      await drained(async () => (await recorded(number)) === 'merged'),
    ).toBe(true);
    const closes = await outboxed(
      PULL_REQUEST_CLOSED,
      'pullRequest',
      urlOf(number),
    );
    expect(closes).toHaveLength(1);
    expect(closes[0]).toMatchObject({ merged: true, reconciled: true });
    expect(await outboxed(TASK_MOVED, 'taskId', task.id.value)).toHaveLength(1);

    const askedBefore = asked;
    expect(await reconciling.reconcile()).toBe(0);
    expect(asked).toBe(askedBefore);

    // The lost close webhook arrives after all: nothing reacts again.
    await app.get<GitHubWebhooksPort>(GITHUB_WEBHOOKS).receive({
      headers: { 'x-github-event': 'pull_request' },
      body: {
        installation: { id: INSTALLATION },
        repository: { full_name: repository },
        action: 'closed',
        pull_request: onGitHub.get(number),
      },
      raw: null,
    });
    await app.get(EventDelivery).drain(2_000);

    expect(
      await outboxed(PULL_REQUEST_CLOSED, 'pullRequest', urlOf(number)),
    ).toHaveLength(1);
    expect(await outboxed(TASK_MOVED, 'taskId', task.id.value)).toHaveLength(1);
    expect((await found(task.id)).version).toBe(completed.version);
  });

  it('finds a pull request opened and merged from a pushed task branch that Spotlight never heard of, and completes the task', async () => {
    const number = 525;
    const task = atCodeReview('Log request duration');
    await tasks.add(task);
    await db.insert(schema.taskPushedHead).values({
      workspaceId: task.workspaceId.value,
      taskId: task.id.value,
      repository,
      commit: 'f'.repeat(40),
      pushedAt: new Date(NOW - 2 * HOUR),
      holdsOthersCommits: false,
    });
    // A person opened the pull request from the task's branch and merged it; GitHub sent no webhook.
    onGitHub.set(number, pull(number, task.branch.value));
    mergedNow(number);
    const reconciling = app.get(ReconcileTaskPullRequests);

    expect(await reconciling.reconcile()).toBeGreaterThanOrEqual(1);

    const completed = await completedTask(task.id);

    expect(completed.pullRequests.map((each) => each.value)).toEqual([
      urlOf(number),
    ]);
    expect(
      await drained(async () => (await recorded(number)) === 'merged'),
    ).toBe(true);
    expect(
      await outboxed(PULL_REQUEST_CLOSED, 'pullRequest', urlOf(number)),
    ).toHaveLength(1);
    expect(await outboxed(TASK_MOVED, 'taskId', task.id.value)).toHaveLength(1);

    // The task now knows its pull request, so its branch is not asked about again.
    const askedBefore = asked;
    expect(await reconciling.reconcile()).toBe(0);
    expect(asked).toBe(askedBefore);
  });
});
