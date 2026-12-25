import { randomInt, randomUUID } from 'node:crypto';

import {
  CHECK_RUNS,
  type CheckRunsPort,
  type SuiteFailedCheckDto,
} from '@github/application/ports/check-runs.port';
import {
  GITHUB_WEBHOOKS,
  type GitHubWebhooksPort,
} from '@github/application/ports/github-webhooks.port';
import { InfrastructureReruns } from '@github/application/services/infrastructure-reruns.service';
import { GitHubWebhookProvider } from '@integrations/infrastructure/webhooks/github.webhook-provider';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { LineRepositoryConfig } from '@lines/domain/value-objects/line-repository-config.vo';
import { DrizzleLineRepository } from '@lines/infrastructure/persistence/drizzle/repositories/line.repository';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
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
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import { eventually } from './support/eventually';
import { deleteRunnersOf } from './support/runners';
import * as schema from './support/schema';
import { mapOf, projectStations } from './support/stations';
import { createTeam } from './support/team';

const MINUTE = 60_000;
const INSTALLATION = randomInt(1_000_000, 9_000_000);
const REPOSITORY_ID = randomInt(1_000_000, 9_000_000);
const NEVER_STARTED_SUITE = 9101;
const FAILING_SUITE = 9102;
const LAST_RUN_SUITE = 9103;
const REFUSED_SUITE = 9104;
const NUL_SUITE = 9105;
const REFUSED_RUN = 66;

let app: INestApplication;
let db: DrizzleDatabase;
let tasks: DrizzleTaskRepository;
let team: Awaited<ReturnType<typeof createTeam>>;
let line: LineMap;
let repository: string;

const rerun: number[] = [];

const failedCheck = (
  name: string,
  steps: number,
  run: number,
  attempt = 1,
): SuiteFailedCheckDto => ({
  name,
  conclusion: 'failure',
  url: null,
  step: steps > 0 ? 'Test' : null,
  summary: null,
  log: steps > 0 ? 'FAIL api/src/incidents.test.ts' : null,
  tests: [],
  failures: [],
  tested: 'merge',
  start: { kind: 'ran', steps },
  workflowRun: { id: run, attempt },
});

const FAILED_IN: Readonly<Record<number, readonly SuiteFailedCheckDto[]>> = {
  [NEVER_STARTED_SUITE]: [
    failedCheck('api-test (1)', 0, 7),
    failedCheck('api-test (2)', 0, 7),
    failedCheck('ci-ok', 0, 8),
  ],
  [FAILING_SUITE]: [failedCheck('api-test (1)', 3, 9)],
  [LAST_RUN_SUITE]: [failedCheck('api-test (1)', 0, 10, 4)],
  [NUL_SUITE]: [
    {
      ...failedCheck('api-test (1)', 3, 11),
      log: `FAIL a${String.fromCharCode(0)}b`,
    },
  ],
  [REFUSED_SUITE]: [failedCheck('api-test (1)', 0, REFUSED_RUN)],
};

// The latest commit of a branch, where a push replaced the one whose checks failed.
const latest = new Map<string, string>();

const checkRuns: CheckRunsPort = {
  onHead: async () => {
    throw new Error('not read here');
  },
  headState: async () => {
    throw new Error('not read here');
  },
  branchState: async () => ({
    commit: 'f'.repeat(40),
    state: 'passing',
    checks: [],
  }),
  branchHead: async (_workspaceId, _repository, branch) =>
    latest.get(branch) ?? null,
  failedInSuite: async (_workspaceId, _repository, suite) =>
    FAILED_IN[suite] ?? [],
  rerunFailedJobs: async (_workspaceId, _repository, run) => {
    if (run === REFUSED_RUN) {
      throw new Error(
        'GitHub would not run again the failed jobs: Resource not accessible by integration',
      );
    }

    rerun.push(run);
  },
  publish: async () => {},
};

const urlOf = (number: number) =>
  `https://github.com/${repository}/pull/${number}`;

const delivered = (event: string, body: Record<string, unknown>) => ({
  headers: { 'x-github-event': event },
  body: {
    installation: { id: INSTALLATION },
    repository: {
      id: REPOSITORY_ID,
      full_name: repository,
      html_url: `https://github.com/${repository}`,
    },
    ...body,
  },
  raw: null,
});

const opened = (number: number, branch: string) =>
  delivered('pull_request', {
    action: 'opened',
    pull_request: {
      id: number,
      number,
      html_url: urlOf(number),
      title: 'Cap responder names',
      body: null,
      state: 'open',
      merged: false,
      user: { login: 'ada', type: 'User' },
      head: { ref: branch },
      created_at: new Date(Date.now() - 30 * MINUTE).toISOString(),
      updated_at: new Date(Date.now() - 30 * MINUTE).toISOString(),
      additions: 10,
      deletions: 2,
      changed_files: 1,
    },
  });

const suiteFailed = (suite: number, number: number, branch: string) =>
  delivered('check_suite', {
    action: 'completed',
    check_suite: {
      id: suite,
      conclusion: 'failure',
      head_branch: branch,
      head_sha: 'a'.repeat(40),
      updated_at: new Date(Date.now() - 2 * MINUTE).toISOString(),
      app: { name: 'GitHub Actions' },
      pull_requests: [
        { number, base: { ref: 'main', repo: { id: REPOSITORY_ID } } },
      ],
    },
    sender: { login: 'github-actions[bot]', type: 'Bot' },
  });

const stationKeyed = (key: string) => {
  const station = line.stationKeyed(StationKey.of(key));

  if (!station) {
    throw new Error(`the Delivery line has no ${key} station`);
  }

  return station;
};

const found = async (id: TaskId): Promise<Task> => {
  const task = await tasks.find(id);

  if (!task) {
    throw new Error(`task ${id.value} is gone`);
  }

  return task;
};

const inReview = async (number: number): Promise<Task> => {
  const task = Task.add({
    line,
    at: stationKeyed('code-review').id,
    title: TaskTitle.of('Cap responder names'),
    rank: TaskRank.of('i'),
    now: new Date(Date.now() - 30 * MINUTE),
    newId: () => randomUUID(),
  }).recordBranchPullRequest(
    { url: PullRequestUrl.of(urlOf(number)), open: true },
    new Date(Date.now() - 30 * MINUTE),
    line,
  );
  await tasks.add(task);
  await app
    .get<GitHubWebhooksPort>(GITHUB_WEBHOOKS)
    .receive(opened(number, task.branch.value));

  return task;
};

const received = async (delivery: ReturnType<typeof delivered>) => {
  await app.get<GitHubWebhooksPort>(GITHUB_WEBHOOKS).receive(delivery);
  const { happenings } = await app.get(GitHubWebhookProvider).read(delivery);
  await app
    .get<HappeningReactionsPort>(HAPPENING_REACTIONS)
    .react(team.workspaceId, team.teamId, happenings, randomUUID());

  return happenings.map((each) => each.happening);
};

beforeAll(async () => {
  app = await openApp((module) =>
    module.overrideProvider(CHECK_RUNS).useValue(checkRuns),
  );
  db = app.get(DRIZZLE);
  tasks = app.get(DrizzleTaskRepository);
  team = await createTeam(db, tasks, `infra-ci-${randomUUID().slice(0, 8)}`);
  repository = `acme/incidents-${randomUUID().slice(0, 8)}`;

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

describe('checks that failed on GitHub before they started (e2e)', () => {
  it('sends the task back for none of them, and runs their failed jobs again once', async () => {
    const task = await inReview(606);

    const failed = suiteFailed(NEVER_STARTED_SUITE, 606, task.branch.value);
    const happened = await received(failed);

    expect(happened).not.toContain('github.checks.failed');
    expect((await found(task.id)).stationId).toEqual(
      stationKeyed('code-review').id,
    );

    await app.get(InfrastructureReruns).rerunDue();
    expect(await eventually(async () => rerun.length === 2)).toBe(true);
    await app.get(InfrastructureReruns).rerunDue();
    expect(await received(failed)).not.toContain('github.checks.failed');
    await app.get(InfrastructureReruns).rerunDue();
    expect([...rerun].sort((a, b) => a - b)).toEqual([7, 8]);
  });

  it('neither sends the task back nor runs anything again for a commit that a push replaced', async () => {
    const task = await inReview(614);
    latest.set(task.branch.value, 'c'.repeat(40));

    for (const suite of [FAILING_SUITE, NEVER_STARTED_SUITE]) {
      expect(
        await received(suiteFailed(suite, 614, task.branch.value)),
      ).not.toContain('github.checks.failed');
    }

    await app.get(InfrastructureReruns).rerunDue();
    expect((await found(task.id)).stationId).toEqual(
      stationKeyed('code-review').id,
    );
  });

  it('sends the task back, saying GitHub stopped the checks, after the last run again', async () => {
    const task = await inReview(610);

    const happened = await received(
      suiteFailed(LAST_RUN_SUITE, 610, task.branch.value),
    );

    expect(happened).toContain('github.checks.failed');
    const after = await found(task.id);
    expect(after.stationId).toEqual(stationKeyed('implementation').id);
    expect(after.notes.map((each) => each.body.value).join('\n')).toContain(
      'GitHub stopped these checks before any step ran.',
    );
    expect(rerun).not.toContain(10);
  });

  it('sends the task back when GitHub refuses to run the checks again, as without Actions: read and write', async () => {
    const task = await inReview(612);

    expect(
      await received(suiteFailed(REFUSED_SUITE, 612, task.branch.value)),
    ).not.toContain('github.checks.failed');

    await app.get(InfrastructureReruns).rerunDue();

    expect(
      await eventually(
        async () =>
          (await found(task.id)).stationId.equals(
            stationKeyed('implementation').id,
          ),
        30_000,
      ),
    ).toBe(true);
    await app.get(InfrastructureReruns).rerunDue();
    expect(rerun).not.toContain(REFUSED_RUN);
  });

  it('still sends the task back when a check failed on a step it ran', async () => {
    const task = await inReview(608);

    const happened = await received(
      suiteFailed(FAILING_SUITE, 608, task.branch.value),
    );

    expect(happened).toContain('github.checks.failed');
    expect((await found(task.id)).stationId).toEqual(
      stationKeyed('implementation').id,
    );
    expect(rerun).not.toContain(9);
  });

  it('sends the task back when the log of the check holds a character Postgres refuses', async () => {
    const task = await inReview(618);

    await received(suiteFailed(NUL_SUITE, 618, task.branch.value));

    const after = await found(task.id);
    expect(after.stationId).toEqual(stationKeyed('implementation').id);
    expect(after.notes.map((each) => each.body.value).join('\n')).toContain(
      'FAIL a\uFFFDb',
    );
  });
});
