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
const NUMBER = 370;
const MERGE_COMMIT = 'd'.repeat(40);

const ago = (hours: number) => new Date(NOW - hours * HOUR).toISOString();

let app: INestApplication;
let db: DrizzleDatabase;
let tasks: DrizzleTaskRepository;
let team: Awaited<ReturnType<typeof createTeam>>;
let line: LineMap;
let repository: string;
let onGitHub: Record<string, unknown> = {};
let asked = 0;

const urlOf = () => `https://github.com/${repository}/pull/${NUMBER}`;

const pull = (over: Record<string, unknown> = {}) => ({
  id: 3700,
  number: NUMBER,
  html_url: urlOf(),
  title: 'Add a nosniff header',
  body: null,
  state: 'open',
  merged: false,
  user: { login: 'ada', type: 'User' },
  head: { ref: 'spotlight/nosniff' },
  created_at: ago(3),
  updated_at: ago(3),
  additions: 4,
  deletions: 0,
  changed_files: 1,
  ...over,
});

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

const recorded = async () => {
  const row = firstOf(
    await db
      .select({ state: schema.pullRequestRecord.state })
      .from(schema.pullRequestRecord)
      .where(eq(schema.pullRequestRecord.pullRequest, urlOf())),
  );

  return row?.state ?? null;
};

beforeAll(async () => {
  app = await openApp((module) =>
    module.overrideProvider(PULL_REQUESTS).useValue(
      partial<PullRequestPort>({
        snapshotOf: async () => {
          asked += 1;
          return pullRequestSnapshotOf({
            ...pull(onGitHub),
            base: { repo: { full_name: repository } },
          });
        },
      }),
    ),
  );
  db = app.get(DRIZZLE);
  tasks = app.get(DrizzleTaskRepository);
  team = await createTeam(db, tasks, `lost-merge-${randomUUID().slice(0, 8)}`);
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

describe('a merge whose webhook never came, of a task finished at the end of its line (e2e)', () => {
  it('asks GitHub, completes the task and records the merge once, and not again when the webhook comes after all', async () => {
    // The Code Review run opened the pull request and finished the task there: it now waits on the merge.
    const run = RunId.of(randomUUID());
    const opened = new Date(NOW - 3 * HOUR);
    const task = Task.add({
      line,
      at: stationKeyed('code-review').id,
      title: TaskTitle.of('Add a nosniff header'),
      rank: TaskRank.of('i'),
      now: opened,
      newId: () => randomUUID(),
    })
      .recordBranchPullRequest(
        { url: PullRequestUrl.of(urlOf()), open: true },
        opened,
        line,
      )
      .assignRun(run, line)
      .finishHere(run, line, {
        line: null,
        body: TaskNoteBody.of('Reviewed; ready to merge.'),
        at: opened,
        voice: Voice.station(run),
      });
    await tasks.add(task);
    expect(task.finished).toBe(true);

    const github = app.get<GitHubWebhooksPort>(GITHUB_WEBHOOKS);
    await github.receive(
      delivered('pull_request', { action: 'opened', pull_request: pull() }),
    );
    expect(await drained(async () => (await recorded()) === 'open')).toBe(true);

    const reconciling = app.get(ReconcileTaskPullRequests);

    // While GitHub still has it open, nothing changes.
    expect(await reconciling.reconcile()).toBe(0);
    expect(asked).toBe(1);

    // GitHub merges the pull request, and its webhook never comes.
    onGitHub = {
      state: 'closed',
      merged: true,
      merged_at: ago(1),
      closed_at: ago(1),
      merge_commit_sha: MERGE_COMMIT,
    };

    expect(await reconciling.reconcile()).toBe(1);

    const completed = await drained(async () => {
      const now = await found(task.id);

      return now.stationId.equals(stationKeyed('completed').id) ? now : null;
    });

    expect(await drained(async () => (await recorded()) === 'merged')).toBe(
      true,
    );
    const closes = await outboxed(PULL_REQUEST_CLOSED, 'pullRequest', urlOf());
    expect(closes).toHaveLength(1);
    expect(closes[0]).toMatchObject({ merged: true, reconciled: true });
    expect(await outboxed(TASK_MOVED, 'taskId', task.id.value)).toHaveLength(1);
    expect(completed.callsForALookBack(line)).toBe(true);

    // The completed task waits on nothing, so GitHub is not asked again.
    expect(await reconciling.reconcile()).toBe(0);
    expect(asked).toBe(2);

    // The lost webhook comes after all: the pull request knows the close, and nothing reacts again.
    await github.receive(
      delivered('pull_request', {
        action: 'closed',
        pull_request: pull({
          state: 'closed',
          merged: true,
          merged_at: ago(1),
          closed_at: ago(1),
          merge_commit_sha: MERGE_COMMIT,
          updated_at: ago(1),
        }),
      }),
    );
    await app.get(EventDelivery).drain(2_000);

    expect(
      await outboxed(PULL_REQUEST_CLOSED, 'pullRequest', urlOf()),
    ).toHaveLength(1);
    expect(await outboxed(TASK_MOVED, 'taskId', task.id.value)).toHaveLength(1);
    expect((await found(task.id)).version).toBe(completed.version);
  });
});
