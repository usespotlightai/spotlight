import { randomUUID } from 'node:crypto';

import {
  PULL_REQUEST_COMMENTS,
  type PullRequestCommentsPort,
  type StickyComment,
} from '@github/application/ports/pull-request-comments.port';
import {
  PULL_REQUESTS,
  type PullRequestPort,
} from '@github/application/ports/pull-request.port';
import {
  WORKSPACE_CONNECTIONS,
  type WorkspaceConnectionsPort,
} from '@github/application/ports/workspace-connections.port';
import {
  CONFIG_CHANGE_COMMITS,
  type ConfigChangeCommitsPort,
} from '@insights/application/ports/config-change-commits.port';
import {
  CONFIG_CHANGE_OUTCOME_LOCKS,
  type ConfigChangeOutcomeLocksPort,
} from '@insights/application/ports/config-change-outcome-locks.port';
import {
  CONFIG_CHANGE_RUNS,
  type ConfigChangeRunsPort,
} from '@insights/application/ports/config-change-runs.port';
import {
  FOLLOW_UPS,
  type FollowUpsPort,
} from '@insights/application/ports/follow-ups.port';
import {
  STATION_CONFIG_PULL_REQUESTS,
  type StationConfigPullRequestsPort,
} from '@insights/application/ports/station-config-pull-requests.port';
import {
  STATION_FACTS,
  type StationFactsPort,
} from '@insights/application/ports/station-facts.port';
import { CommentConfigChangeOutcomes } from '@insights/application/services/comment-config-change-outcomes.service';
import { ConfigChangeOutcomes } from '@insights/application/services/config-change-outcomes.service';
import { DeleteInsights } from '@insights/application/services/delete-insights.service';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { LinkConfigChangePullRequests } from '@insights/application/services/link-config-change-pull-requests.service';
import { RemeasureConfigChangeOutcomes } from '@insights/application/services/remeasure-config-change-outcomes.service';
import { ConfigChangeOutcomeVersionConflictError } from '@insights/domain/exceptions/config-change-outcome-version-conflict.error';
import { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import { DrizzleConfigChangeOutcomeRepository } from '@insights/infrastructure/persistence/drizzle/repositories/config-change-outcome.repository';
import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import { EventOutbox } from '@platform/events/event-outbox';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  DISPATCH_ENDED,
  type DispatchEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/dispatch-ended.integration-event';
import {
  RUN_USAGE_RECORDED,
  type RunUsageRecordedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-usage-recorded.integration-event';
import {
  TASK_ACTED_ON,
  type TaskActedOnIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-acted-on.integration-event';
import {
  ERROR_REPORTS,
  type ErrorReportsPort,
} from '@shared-kernel/application/ports/error-reports.port';
import {
  ID_GENERATOR,
  type IdGeneratorPort,
} from '@shared-kernel/application/ports/id-generator.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, inArray, isNotNull, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { aDispatch, outcomeOf, RAN_IN, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { addedTask, createTeam } from './support/team';

const SPEC = {
  command: { executable: 'sh', args: [] },
  briefing: 'do the thing',
  handover: { options: [], noteLimit: 0 },
  resume: {},
};

const CONFIG = {
  prompt: 'Implement the task.',
  harness: 'claude-code',
  model: 'sonnet',
  effort: null,
  profile: null,
  image: null,
  repositories: [],
  skills: [],
  tools: [],
  decisions: false,
  memories: false,
  memoryFiles: [],
};

const BEFORE = 'a'.repeat(64);

const AFTER = 'b'.repeat(64);

const NEWER = 'd'.repeat(64);

const PULL_REQUEST = 'https://github.com/acme/config/pull/7';

const APPLIED_PULL_REQUEST = 'https://github.com/acme/config/pull/12';

const APPLIED_SHA = 'c'.repeat(40);

const WINDOW = 10;

const MINUTE = 60_000;

const NOW = Date.now();

const ago = (minutes: number) => new Date(NOW - minutes * MINUTE);

const comments: StickyComment[] = [];

const commentsStub: PullRequestCommentsPort = {
  upsert: async (comment) => {
    comments.push(comment);
  },
  delete: async () => undefined,
};

const connectionsStub: WorkspaceConnectionsPort = {
  isConnected: async () => true,
};

const lookedUp: string[] = [];

const pullRequestsStub = partial<PullRequestPort>({
  ofCommit: async (_workspaceId, repository, sha) => {
    lookedUp.push(`${repository.value}@${sha}`);
    return [
      {
        number: 11,
        url: 'https://github.com/acme/config/pull/11',
        title: 'Try a model',
        merged: false,
      },
      {
        number: 12,
        url: APPLIED_PULL_REQUEST,
        title: 'Shorter prompt',
        merged: true,
      },
    ];
  },
});

interface Bench {
  readonly team: Awaited<ReturnType<typeof createTeam>>;
  readonly stationId: string;
}

let app: INestApplication;
let db: DrizzleDatabase;

const drained = async () => {
  await app.get(EventDelivery).drain(2_000);
};

const commented = async () => {
  await drained();
  await app.get(CommentConfigChangeOutcomes).processDue();
};

const commentJobs = () => db.select().from(schema.configChangeOutcomeComment);

// The job that comments can save what is being erased. The deletion then starts again, as the delivery of its event does.
const erased = (scope: DeletionScope) =>
  eventually(async () => {
    try {
      await app.get(DeleteInsights).configChangeOutcomes(scope);
      return true;
    } catch (error) {
      if (error instanceof ConfigChangeOutcomeVersionConflictError) {
        return false;
      }
      throw error;
    }
  });

type Size = 'small' | 'large';

const STEPS: Readonly<Record<Size, number>> = { small: 5, large: 200 };

const usageOf = (
  { team }: Bench,
  runId: string,
  taskId: string,
  size: Size,
): RunUsageRecordedIntegrationEvent => ({
  kind: RUN_USAGE_RECORDED,
  runId,
  workspaceId: team.workspaceId.value,
  requester: {
    owner: 'work',
    kind: 'task',
    id: taskId,
    token: '0',
    team: team.teamId.value,
  },
  listed: true,
  attempt: 1,
  usage: {
    known: true,
    ms: 60_000,
    steps: STEPS[size],
    errors: 0,
    changedLines: 0,
    contextTokens: null,
    contextWindow: null,
    contextOverflowed: false,
    harnessCost: 0.1,
    harnessCurrency: 'USD',
    spentCosts: [{ amount: 0.1, currency: 'USD' }],
    unpricedCalls: 0,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    servers: [],
    skillsRead: [],
    metered: { calls: 0, inputTokens: 0, outputTokens: 0, cost: null },
  },
});

const ranAndEnded = async (
  { team, stationId }: Bench,
  fingerprint: string,
  minutesAgo: number,
  taskId = team.list.id.value,
  size: Size | null = null,
): Promise<string> => {
  const runId = randomUUID();

  await db.insert(schema.run).values({
    id: runId,
    workspaceId: team.workspaceId.value,
    harness: 'dev',
    ...requestedByTask(taskId, { teamId: team.teamId.value }),
    state: 'completed',
    ...outcomeOf('completed'),
    spec: SPEC,
    createdAt: ago(minutesAgo + 3),
    ranIn: RAN_IN,
    startedAt: ago(minutesAgo + 2),
    firstStartedAt: ago(minutesAgo + 2),
    queuedMs: MINUTE,
    runningMs: 2 * MINUTE,
    endedAt: ago(minutesAgo),
  });
  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      taskId,
      stationId,
      fingerprint,
      config: { ...CONFIG, prompt: `Implement the task on ${fingerprint}.` },
      orderedAt: ago(minutesAgo + 3),
      endedAt: ago(minutesAgo),
    }),
  );

  const ended: DispatchEndedIntegrationEvent = {
    kind: DISPATCH_ENDED,
    runId,
    workspaceId: team.workspaceId.value,
    taskId,
    stationId,
    driver: 'line',
    handsOver: true,
    outcome: 'completed',
    failure: null,
    stopped: false,
  };

  await app
    .get(EventOutbox)
    .record(
      size === null
        ? [ended]
        : [ended, usageOf({ team, stationId }, runId, taskId, size)],
    );

  return runId;
};

const decided = async (
  { team, stationId }: Bench,
  runId: string,
  action: 'sent-back' | 'accepted',
  minutesAgo: number,
) => {
  const acted: TaskActedOnIntegrationEvent = {
    kind: TASK_ACTED_ON,
    taskId: team.list.id.value,
    workspaceId: team.workspaceId.value,
    stationId,
    action,
    by: team.owner.value,
    afterRunId: runId,
    at: ago(minutesAgo).toISOString(),
    tool: null,
    server: null,
  };

  await app.get(EventOutbox).record([acted]);
};

const runsDecided = async (
  bench: Bench,
  fingerprint: string,
  action: 'sent-back' | 'accepted',
  startingAgo: number,
  count: number,
  sizeAt: ((at: number) => Size) | null = null,
) => {
  for (let at = 0; at < count; at += 1) {
    const minutesAgo = startingAgo - at * 5;
    const size = sizeAt?.(at) ?? null;
    const runId = await ranAndEnded(
      bench,
      fingerprint,
      minutesAgo,
      bench.team.list.id.value,
      size,
    );

    await eventually(async () => {
      await drained();
      const facts = await db
        .select()
        .from(schema.runFact)
        .where(
          and(
            eq(schema.runFact.runId, runId),
            size === null ? undefined : eq(schema.runFact.usageRecorded, true),
          ),
        );
      return facts.length > 0 ? facts : null;
    }, 60_000);
    await decided(bench, runId, action, minutesAgo - 1);
    await eventually(async () => {
      await drained();
      const facts = await db
        .select()
        .from(schema.runFact)
        .where(
          and(
            eq(schema.runFact.runId, runId),
            eq(schema.runFact.decidingAction, action),
          ),
        );
      return facts.length > 0 ? facts : null;
    }, 60_000);
  }
};

const outcomeNotices = ({ team }: Bench) =>
  db
    .select()
    .from(schema.notice)
    .where(
      and(
        eq(schema.notice.teamId, team.teamId.value),
        like(schema.notice.subject, 'config-change-outcome %'),
      ),
    );

interface OutcomesBody {
  readonly outcomes: readonly {
    readonly stationId: string;
    readonly window: string;
    readonly collected: number;
    readonly windowRuns: number;
    readonly pullRequest: string | null;
    readonly baseline: string | null;
    readonly tookEffectAt: string;
    readonly measures: readonly {
      readonly measure: string;
      readonly verdict: string | null;
      readonly uncompared: string | null;
      readonly runsBefore: number;
      readonly difference: unknown;
    }[];
  }[];
}

const outcomesRead = async ({ team }: Bench): Promise<OutcomesBody> => {
  const answer = await served(app)
    .get(`/api/teams/${team.teamId.value}/insights/config-change-outcomes`)
    .set(TEST_USER_HEADER, team.owner.value);

  expect(answer.status).toBe(200);

  return bodyOf<OutcomesBody>(answer);
};

const benched = async (): Promise<Bench> => {
  const team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `outcomes-${randomUUID().slice(0, 8)}`,
  );
  const stationId = randomUUID();
  const completed = present(itemAt(team.line.stations, 1));

  await db
    .update(schema.station)
    .set({ position: 2 })
    .where(eq(schema.station.id, completed.id.value));
  await insertStations(db, {
    id: stationId,
    workspaceId: team.workspaceId.value,
    lineId: team.line.id.value,
    key: 'build',
    name: 'Build',
    position: 1,
    alerts: [],
  });

  return { team, stationId };
};

const commentsOn = (url: string) =>
  comments.filter((comment) => comment.pullRequest.value === url);

let searched: Bench;

let applied: Bench;

let cutShort: Bench;

let waiting: Bench;

let reverted: Bench;

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(PULL_REQUEST_COMMENTS)
      .useValue(commentsStub)
      .overrideProvider(WORKSPACE_CONNECTIONS)
      .useValue(connectionsStub)
      .overrideProvider(PULL_REQUESTS)
      .useValue(pullRequestsStub),
  );
  db = app.get(DRIZZLE);
  searched = await benched();
  applied = await benched();
  cutShort = await benched();
  waiting = await benched();
  reverted = await benched();
  const { team, stationId } = searched;
  await db.insert(schema.configPullRequest).values({
    id: randomUUID(),
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    searchId: randomUUID(),
    candidateId: randomUUID(),
    lineId: team.line.id.value,
    stationId,
    stationKey: 'build',
    candidateName: 'Shorter prompt',
    repository: 'acme/config',
    path: 'line.yml',
    branch: 'spotlight/build',
    state: 'closed',
    open: false,
    url: PULL_REQUEST,
    number: 7,
    proposing: AFTER,
    retries: 0,
    createdAt: ago(500),
    updatedAt: ago(500),
  });
}, 60_000);

afterAll(async () => {
  await app.close();
});

describe('the outcome of a station config change (e2e)', () => {
  it(`collects ${WINDOW} runs after the change, then comments the verdict on the config pull request and sends the team one notice when a measure is worse`, async () => {
    await runsDecided(searched, BEFORE, 'accepted', 400, WINDOW);
    await runsDecided(searched, AFTER, 'sent-back', 300, WINDOW - 1);

    const collecting = await outcomesRead(searched);

    expect(collecting.outcomes).toEqual([
      expect.objectContaining({
        stationId: searched.stationId,
        window: 'collecting',
        collected: WINDOW - 1,
        windowRuns: WINDOW,
        pullRequest: PULL_REQUEST,
        measures: [],
      }),
    ]);
    expect(commentsOn(PULL_REQUEST)).toEqual([]);
    expect(await outcomeNotices(searched)).toEqual([]);

    await runsDecided(searched, AFTER, 'sent-back', 300 - (WINDOW - 1) * 5, 1);

    const notices = await eventually(async () => {
      await commented();
      const found = await outcomeNotices(searched);
      return found.length > 0 && comments.length > 0 ? found : null;
    }, 60_000);

    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      form: 'advice',
      externalUrl: PULL_REQUEST,
      points: ['Sent back or held: 0% before, 100% after.'],
    });
    expect(notices[0]?.headline).toContain('acme/config#7');
    expect(comments).toHaveLength(1);
    expect(comments[0]).toMatchObject({
      workspaceId: searched.team.workspaceId,
      marker: '<!-- spotlight:config-change-outcome -->',
    });
    expect(comments[0]?.pullRequest.value).toBe(PULL_REQUEST);
    expect(comments[0]?.body).toContain('| Sent back or held | 0% | 100% |');
    await eventually(async () =>
      (await commentJobs()).length === 0 ? true : null,
    );

    const closed = await outcomesRead(searched);

    expect(closed.outcomes).toEqual([
      expect.objectContaining({
        window: 'closed',
        collected: WINDOW,
        measures: [
          expect.objectContaining({
            measure: 'follow-ups-per-run',
            verdict: 'no-clear-difference',
          }),
          expect.objectContaining({
            measure: 'sent-back-or-held-rate',
            verdict: 'worse',
          }),
          expect.objectContaining({
            measure: 'cost-per-successful-run',
            difference: null,
            verdict: null,
          }),
          expect.objectContaining({
            measure: 'asked-a-person-rate',
            before: 0,
            after: 0,
            verdict: 'no-clear-difference',
          }),
          expect.objectContaining({
            measure: 'run-time',
            before: 2 * MINUTE,
            after: 2 * MINUTE,
            verdict: 'no-clear-difference',
          }),
        ],
      }),
    ]);
  }, 600_000);

  it('keeps one notice and one comment once the window is closed', async () => {
    await runsDecided(searched, AFTER, 'sent-back', 200, 2);
    await commented();
    await commented();

    expect(await outcomeNotices(searched)).toHaveLength(1);
    expect(comments).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.configChangeOutcome)
        .where(
          inArray(schema.configChangeOutcome.stationId, [searched.stationId]),
        ),
    ).toHaveLength(1);
  }, 300_000);

  it('resolves the worse-config advice once the next config change at the station opens its outcome', async () => {
    expect(
      (await outcomeNotices(searched)).map((each) => each.resolvedAt),
    ).toEqual([null]);

    await runsDecided(searched, NEWER, 'accepted', 150, 1);

    const resolved = await eventually(async () => {
      await drained();
      const found = await outcomeNotices(searched);
      return found.every((each) => each.resolvedAt !== null) ? found : null;
    }, 60_000);

    expect(resolved).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.configChangeOutcome)
        .where(eq(schema.configChangeOutcome.stationId, searched.stationId)),
    ).toHaveLength(2);
  }, 300_000);

  it('finds the pull request of a config a person applied from a commit, and comments the verdict there', async () => {
    const { team, stationId } = applied;
    await runsDecided(applied, BEFORE, 'accepted', 400, WINDOW);

    const line = await served(app)
      .get(`/api/v1/resources/lines/${team.line.id.value}`)
      .set(TEST_USER_HEADER, team.owner.value);
    const { version, definition } = bodyOf<{
      readonly version: number;
      readonly definition: Readonly<Record<string, unknown>>;
    }>(line);
    const put = await served(app)
      .put(`/api/v1/resources/lines/${team.line.id.value}`)
      .set(TEST_USER_HEADER, team.owner.value)
      .set('If-Match', `"${version}"`)
      .set('Spotlight-Source-Commit', `acme/config@${APPLIED_SHA}`)
      .send({ ...definition, name: 'Delivery, shorter' });

    expect(put.status).toBe(200);

    const recorded = await db
      .select()
      .from(schema.appliedCommit)
      .where(eq(schema.appliedCommit.lineId, team.line.id.value));

    expect(recorded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stationId,
          repository: 'acme/config',
          sha: APPLIED_SHA,
        }),
      ]),
    );

    await db
      .update(schema.appliedCommit)
      .set({ appliedAt: ago(330) })
      .where(eq(schema.appliedCommit.lineId, team.line.id.value));
    await runsDecided(applied, AFTER, 'sent-back', 300, WINDOW);

    const notices = await eventually(async () => {
      await drained();
      await app.get(LinkConfigChangePullRequests).processDue();
      await app.get(LinkConfigChangePullRequests).idle();
      await commented();
      const found = await outcomeNotices(applied);
      return found.length > 0 && commentsOn(APPLIED_PULL_REQUEST).length > 0
        ? found
        : null;
    }, 60_000);

    expect(lookedUp).toEqual([`acme/config@${APPLIED_SHA}`]);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ externalUrl: APPLIED_PULL_REQUEST });
    expect(commentsOn(APPLIED_PULL_REQUEST)).toHaveLength(1);
    expect(commentsOn(APPLIED_PULL_REQUEST)[0]).toMatchObject({
      workspaceId: team.workspaceId,
    });
    expect((await outcomesRead(applied)).outcomes).toEqual([
      expect.objectContaining({
        stationId,
        window: 'closed',
        pullRequest: APPLIED_PULL_REQUEST,
      }),
    ]);
  }, 600_000);

  it('erases the comment jobs a deleted team leaves with no outcome, and every comment job of a deleted workspace', async () => {
    const linked = firstOf(
      await db
        .select()
        .from(schema.configChangeOutcome)
        .where(isNotNull(schema.configChangeOutcome.pullRequest)),
    );

    const linkedPullRequest = linked?.pullRequest;

    if (!linked || !nonEmpty(linkedPullRequest)) {
      throw new Error('no outcome is linked to a pull request yet');
    }

    // The clock can still be ending the job of a comment that the test before saw.
    await eventually(async () => {
      await drained();
      return (await commentJobs()).length === 0;
    });

    const elsewhere = randomUUID();
    // Due later, so that the clock of the app does not post and end them: only a deletion can take them.
    const job = (workspaceId: string, pullRequest: string) => ({
      workspaceId,
      pullRequest,
      requests: 1,
      jobDueAt: new Date(Date.now() + 60 * MINUTE),
    });
    const orphaned = `https://github.com/acme/config/pull/${randomUUID().slice(0, 6)}`;

    await db
      .insert(schema.configChangeOutcomeComment)
      .values([
        job(linked.workspaceId, linkedPullRequest),
        job(linked.workspaceId, orphaned),
        job(elsewhere, orphaned),
      ]);

    await erased(
      DeletionScope.ofTeam(
        WorkspaceId.of(linked.workspaceId),
        TeamId.of(randomUUID()),
      ),
    );

    const afterTeam = await commentJobs();

    expect(afterTeam).toContainEqual(
      expect.objectContaining({
        workspaceId: linked.workspaceId,
        pullRequest: linkedPullRequest,
      }),
    );
    expect(afterTeam).not.toContainEqual(
      expect.objectContaining({
        workspaceId: linked.workspaceId,
        pullRequest: orphaned,
      }),
    );
    expect(afterTeam).toContainEqual(
      expect.objectContaining({ workspaceId: elsewhere }),
    );

    await erased(DeletionScope.ofWorkspace(WorkspaceId.of(elsewhere)));

    expect(
      (await commentJobs()).filter((each) => each.workspaceId === elsewhere),
    ).toEqual([]);

    await db
      .delete(schema.configChangeOutcomeComment)
      .where(
        eq(schema.configChangeOutcomeComment.workspaceId, linked.workspaceId),
      );
  });

  it('closes an outcome as superseded, with its partial numbers and no verdict, when a newer config change takes effect first', async () => {
    await runsDecided(cutShort, BEFORE, 'accepted', 400, WINDOW);
    await runsDecided(cutShort, AFTER, 'sent-back', 300, 3);
    await runsDecided(cutShort, NEWER, 'accepted', 200, 1);

    const read = await eventually(async () => {
      await drained();
      const found = await outcomesRead(cutShort);
      return found.outcomes.some((each) => each.window === 'superseded')
        ? found
        : null;
    }, 60_000);

    const superseded = read.outcomes.find(
      (each) => each.window === 'superseded',
    );

    expect(superseded).toMatchObject({ collected: 3 });
    expect(superseded?.measures.length).toBeGreaterThan(0);
    expect(
      superseded?.measures.every(
        (each) => each.verdict === null && each.difference === null,
      ),
    ).toBe(true);
    expect(
      read.outcomes.filter((each) => each.window === 'collecting'),
    ).toEqual([expect.objectContaining({ collected: 1 })]);
    expect(await outcomeNotices(cutShort)).toEqual([]);
  }, 600_000);

  it('compares a quick revert with the earlier runs of the config it brings back, and says so', async () => {
    const mixed = (at: number): Size => (at % 2 === 0 ? 'small' : 'large');

    // Shaped like R5-31 on tidepool: the bad config has more than a window of
    // labelled runs, but fewer than a window of the sizes run after the revert.
    await runsDecided(reverted, BEFORE, 'accepted', 900, 2 * WINDOW, mixed);
    await runsDecided(reverted, AFTER, 'sent-back', 790, WINDOW + 2, (at) =>
      at < 4 ? 'small' : 'large',
    );
    await runsDecided(reverted, BEFORE, 'accepted', 500, WINDOW, () => 'small');

    const read = await eventually(async () => {
      await drained();
      const found = await outcomesRead(reverted);
      return found.outcomes.filter((each) => each.window === 'closed')
        .length === 2
        ? found
        : null;
    }, 60_000);
    const newestFirst = [...read.outcomes].sort((one, other) =>
      other.tookEffectAt.localeCompare(one.tookEffectAt),
    );
    const revert = present(itemAt(newestFirst, 0));
    const bad = present(itemAt(newestFirst, 1));

    expect(bad.baseline).toBe('previous-config');

    expect(revert.baseline).toBe('restored-config');
    expect(revert.measures).toContainEqual(
      expect.objectContaining({
        measure: 'sent-back-or-held-rate',
        verdict: 'no-clear-difference',
        uncompared: null,
        runsBefore: WINDOW,
      }),
    );
    expect(revert.measures.every((each) => each.uncompared === null)).toBe(
      true,
    );
  }, 600_000);

  it('reads an outcome closed before the newer measures and causes, with the measures it had', async () => {
    const { team, stationId } = reverted;
    const measure = (name: string, verdict: string | null) => ({
      measure: name,
      before: 0,
      after: 0,
      difference: verdict === null ? null : { estimate: 0, low: 0, high: 0 },
      verdict,
      currency: null,
      runsBefore: 8,
      runsAfter: WINDOW,
      likeWithLike: true,
    });

    await db.insert(schema.configChangeOutcome).values({
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      lineId: team.line.id.value,
      stationId,
      fingerprintBefore: NEWER,
      fingerprintAfter: AFTER,
      firstRunId: randomUUID(),
      tookEffectAt: ago(20),
      pending: false,
      collected: WINDOW,
      closedAt: ago(10),
      closedAs: 'closed',
      measures: [
        measure('follow-ups-per-run', null),
        measure('sent-back-or-held-rate', null),
        measure('cost-per-successful-run', null),
      ],
    });

    const old = (await outcomesRead(reverted)).outcomes.find(
      (each) => each.tookEffectAt === ago(20).toISOString(),
    );

    expect(old).toMatchObject({
      window: 'closed',
      baseline: 'previous-config',
    });
    expect(
      old?.measures.map((each) => [each.measure, each.uncompared]),
    ).toEqual([
      ['follow-ups-per-run', 'few-runs-before'],
      ['sent-back-or-held-rate', 'few-runs-before'],
      ['cost-per-successful-run', 'few-runs-before'],
    ]);
  }, 60_000);

  it('measures a waiting outcome again once the label wait of its early run ends, with no other event', async () => {
    const quiet = await addedTask(app.get(DrizzleTaskRepository), waiting.team);

    await runsDecided(waiting, BEFORE, 'accepted', 400, WINDOW);
    await ranAndEnded(waiting, AFTER, 340, quiet.id.value);
    await runsDecided(waiting, AFTER, 'sent-back', 300, WINDOW);

    const collecting = await eventually(async () => {
      await drained();
      const found = await outcomesRead(waiting);
      return found.outcomes.some((each) => each.collected === WINDOW)
        ? found
        : null;
    }, 60_000);

    expect(collecting.outcomes).toEqual([
      expect.objectContaining({ window: 'collecting', collected: WINDOW }),
    ]);

    const due = await db
      .select({ remeasureAt: schema.configChangeOutcome.remeasureAt })
      .from(schema.configChangeOutcome)
      .where(eq(schema.configChangeOutcome.stationId, waiting.stationId));

    expect(due.map((each) => each.remeasureAt)).toEqual([
      new Date(ago(340).getTime() + 7 * 24 * 60 * MINUTE),
    ]);

    const later = {
      now: () => new Date(Date.now() + 8 * 24 * 60 * MINUTE),
      sleep: async () => undefined,
    };
    const outcomes = app.get(DrizzleConfigChangeOutcomeRepository);
    const measuring = new ConfigChangeOutcomes(
      {
        outcomes,
        facts: app.get<StationFactsPort>(STATION_FACTS),
        runs: app.get<ConfigChangeRunsPort>(CONFIG_CHANGE_RUNS),
        followUps: app.get<FollowUpsPort>(FOLLOW_UPS),
        pullRequests: app.get<StationConfigPullRequestsPort>(
          STATION_CONFIG_PULL_REQUESTS,
        ),
        commits: app.get<ConfigChangeCommitsPort>(CONFIG_CHANGE_COMMITS),
      },
      app.get(FactRecorder),
      app.get<ConfigChangeOutcomeLocksPort>(CONFIG_CHANGE_OUTCOME_LOCKS),
      app.get<IdGeneratorPort>(ID_GENERATOR),
      later,
    );

    await new RemeasureConfigChangeOutcomes(
      outcomes,
      measuring,
      later,
      app.get<ErrorReportsPort>(ERROR_REPORTS),
      app.get<LoggerPort>(LOGGER),
    ).processDue();

    expect((await outcomesRead(waiting)).outcomes).toEqual([
      expect.objectContaining({ window: 'closed', collected: WINDOW }),
    ]);
    expect(
      (
        await db
          .select({ remeasureAt: schema.configChangeOutcome.remeasureAt })
          .from(schema.configChangeOutcome)
          .where(eq(schema.configChangeOutcome.stationId, waiting.stationId))
      ).map((each) => each.remeasureAt),
    ).toEqual([null]);
  }, 600_000);
});
