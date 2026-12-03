import { randomUUID } from 'node:crypto';

import {
  STATION_VARIANTS,
  type StationVariantsPort,
} from '@lines/application/ports/station-variants.port';
import {
  CanaryPolicy,
  type CanarySettings,
} from '@lines/domain/value-objects/canary-policy.vo';
import {
  CANARY_PATTERNS,
  type CanaryPatternsPort,
} from '@replays/application/ports/canary-patterns.port';
import {
  CANARY_RUNS,
  type CanaryRunsPort,
} from '@replays/application/ports/canary-runs.port';
import {
  CANARY_STATIONS,
  type CanaryStationsPort,
} from '@replays/application/ports/canary-stations.port';
import type {
  RunSettlement,
  RunSettlementsPort,
} from '@replays/application/ports/run-settlements.port';
import {
  CANARY_FAILED_COMMENT,
  CloseStaleConfigPullRequests,
} from '@replays/application/services/close-stale-config-pull-requests.service';
import { ReadCanaries } from '@replays/application/services/read-canaries.service';
import { StationConfigs } from '@replays/application/services/station-configs.service';
import { Canary } from '@replays/domain/aggregates/canary.aggregate';
import { CanaryRunningError } from '@replays/domain/exceptions/canary-running.error';
import { CANARY_LEAST_SETTLED } from '@replays/domain/services/canary-reading';
import { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import { DrizzleCanaryRepository } from '@replays/infrastructure/persistence/drizzle/repositories/canary.repository';
import { DrizzleConfigPullRequestRepository } from '@replays/infrastructure/persistence/drizzle/repositories/config-pull-request.repository';
import { DrizzleSearchRepository } from '@replays/infrastructure/persistence/drizzle/repositories/search.repository';
import {
  REVIEW_SUBMITTED,
  type ReviewSubmittedIntegrationEvent,
} from '@shared-kernel/application/integration-events/review-submitted.integration-event';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TaskRunAssigned } from '@work/domain/events/task-run-assigned.event';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { scheduleOf } from './support/auto-searches';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import {
  app,
  BUILD,
  CONFIG,
  CONFIG_FILE,
  createSet,
  db,
  DELIVERY,
  delivered,
  github,
  GITHUB_ID_BASE,
  liveBlock,
  openSearchFlow,
  owner,
  team,
  teamNotices,
  teamPath,
  tenTasks,
  WITHIN,
} from './support/search-flow';

openSearchFlow();

interface CanaryRead {
  readonly canaryId: string;
  readonly state: string;
  readonly ending: string | null;
  readonly approvedBy: string;
  readonly share: number;
  readonly decision: string | null;
  readonly variant: { readonly settled: number } | null;
}

let numbered = 100;

const canaryOn = async (settings: Partial<CanarySettings>) =>
  db
    .update(schema.line)
    .set({
      maintenance: {
        enabled: true,
        station: 'build',
        maxOpen: 2,
        file: 'ask',
        search: 'automatic',
        canary: { ...CanaryPolicy.DEFAULT.toPrimitives(), ...settings },
      },
    })
    .where(eq(schema.line.id, DELIVERY));

// A search's open config pull request at Build, proposing the live block with another prompt.
const anOpenPullRequest = async (prompt: string) => {
  const configs = app.get(StationConfigs);
  const live = await configs.live(LineId.of(DELIVERY), StationId.of(BUILD));
  const block = { ...(await liveBlock()), prompt };
  const validated = await configs.validate(
    LineId.of(DELIVERY),
    StationId.of(BUILD),
    block,
  );

  if (!live || !validated?.ok) {
    throw new Error('the candidate block is not valid');
  }

  // A station has one open config pull request at a time.
  await db
    .update(schema.configPullRequest)
    .set({ state: 'closed', open: false, closedBecause: 'by-person' })
    .where(
      and(
        eq(schema.configPullRequest.stationId, BUILD),
        eq(schema.configPullRequest.open, true),
      ),
    );

  const candidateId = randomUUID();
  const searchId = randomUUID();
  const id = randomUUID();
  const number = (numbered += 1);
  const at = new Date();

  await db.insert(schema.replayCandidate).values({
    id: candidateId,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    lineId: DELIVERY,
    stationId: BUILD,
    teamKey: team.slug,
    lineKey: 'delivery',
    stationKey: 'build',
    name: `canary-${number}`,
    kind: 'searched',
    station: validated.block.value,
    fingerprint: validated.fingerprint.value,
    behaviourHash: validated.hashes.behaviour,
    scoringHash: validated.hashes.scoring,
    checksChanges: validated.scoring.checksChanges,
    claims: [...validated.scoring.judge.claims],
    passThreshold: validated.scoring.judge.passThreshold,
    rubricVersion: validated.scoring.rubricVersion,
    changedFrom: live.fingerprint.value,
    changes: [],
    searchId,
    iteration: 1,
    hypothesis: 'Test the order first.',
    createdAt: at,
  });
  await db.insert(schema.configPullRequest).values({
    id,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    searchId,
    candidateId,
    lineId: DELIVERY,
    stationId: BUILD,
    stationKey: 'build',
    candidateName: `canary-${number}`,
    repository: CONFIG,
    path: CONFIG_FILE,
    branch: `spotlight/search-canary-${number}`,
    state: 'opened',
    open: true,
    url: `https://github.com/${CONFIG}/pull/${number}`,
    number,
    hostId: GITHUB_ID_BASE + number,
    basedOn: live.fingerprint.value,
    proposing: validated.fingerprint.value,
    checkedAt: at,
    lastCommit: `commit_${number}`,
    retries: 0,
    createdAt: at,
    updatedAt: at,
  });
  github.statuses.set(number, { state: 'open', closedAt: null });

  return { id, number, proposing: validated.fingerprint.value };
};

const started = async (pullRequestId: string): Promise<CanaryRead> => {
  const response = await owner().post(
    `${teamPath()}/config-pull-requests/${pullRequestId}/canary`,
  );

  expect(response.status, JSON.stringify(response.body)).toBe(200);

  return bodyOf<CanaryRead>(response);
};

const canaryRead = async (canaryId: string): Promise<CanaryRead> =>
  bodyOf<CanaryRead>(
    await owner().get(`${teamPath()}/canaries/${canaryId}`).expect(200),
  );

const dispatched = async (): Promise<void> => {
  const taskId = randomUUID();
  const runId = randomUUID();

  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/canary-${taskId}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId.value,
    stationId: BUILD,
    title: `Drain queue ${taskId.slice(0, 4)}`,
    description: 'It stalls on restart.',
    originStationId: BUILD,
    createdById: team.owner.value,
    assigneeId: team.owner.value,
    currentRunId: runId,
  });
  await delivered(
    new TaskRunAssigned(TaskId.of(taskId), team.workspaceId, RunId.of(runId)),
  );
};

// Reads canaries over the runs work recorded, settled as the test says.
const readerSettling = (
  settle: (arm: 'live' | 'variant') => RunSettlement,
  runs?: CanaryRunsPort,
) => {
  const canaryRuns = runs ?? app.get<CanaryRunsPort>(CANARY_RUNS);
  const arms = new Map<string, 'live' | 'variant'>();
  const settlements: RunSettlementsPort = {
    of: async (runIds) =>
      new Map(
        runIds.map((runId) => [runId, settle(arms.get(runId) ?? 'live')]),
      ),
  };

  return new ReadCanaries(
    app.get(DrizzleCanaryRepository),
    app.get(DrizzleConfigPullRequestRepository),
    app.get<CanaryStationsPort>(CANARY_STATIONS),
    app.get(StationConfigs),
    {
      of: async (canaryId) => {
        const known = await canaryRuns.of(canaryId);
        known.forEach((each) => arms.set(each.runId, each.arm));
        return known;
      },
    },
    settlements,
    app.get(DrizzleSearchRepository),
    app.get<CanaryPatternsPort>(CANARY_PATTERNS),
    app.get<ClockPort>(CLOCK),
    app.get<LoggerPort>(LOGGER),
  );
};

const settledAs = (sentBackOrHeld: boolean): RunSettlement => ({
  settled: true,
  sentBackOrHeld,
  checkFailed: false,
  cost: { amount: 1, currency: 'USD' },
});

const readNow = async (reader: ReadCanaries, canaryId: string) => {
  const canary = await app
    .get(DrizzleCanaryRepository)
    .find(CanaryId.of(canaryId));

  if (!canary) {
    throw new Error(`no canary ${canaryId}`);
  }

  return reader.read(canary);
};

const pullRequestRow = async (id: string) =>
  firstOf(
    await db
      .select()
      .from(schema.configPullRequest)
      .where(eq(schema.configPullRequest.id, id)),
  );

const variantAtBuild = () =>
  app.get<StationVariantsPort>(STATION_VARIANTS).at(StationId.of(BUILD));

describe('a canary', () => {
  it('runs on the line’s share of tasks once a person approves, fails early when the new config is worse, closes its pull request and rejects its config', async () => {
    await canaryOn({ share: 0.5 });
    await createSet(tenTasks);
    await eventually(
      async () =>
        (await scheduleOf({ app, db, lineId: DELIVERY, stationId: BUILD })) !==
        undefined,
      WITHIN,
    );
    const pullRequest = await anOpenPullRequest('Build it, slowly.');

    const canary = await started(pullRequest.id);

    expect(canary).toMatchObject({
      state: 'running',
      share: 0.5,
      approvedBy: `person:${team.owner.value}`,
    });
    expect((await variantAtBuild())?.id).toBe(canary.canaryId);
    expect((await started(pullRequest.id)).canaryId).toBe(canary.canaryId);

    for (let each = 0; each < 70; each += 1) {
      await dispatched();
    }

    const arms = await app
      .get<CanaryRunsPort>(CANARY_RUNS)
      .of(CanaryId.of(canary.canaryId));
    expect(
      arms.filter((each) => each.arm === 'variant').length,
    ).toBeGreaterThanOrEqual(CANARY_LEAST_SETTLED);
    expect(
      arms.filter((each) => each.arm === 'live').length,
    ).toBeGreaterThanOrEqual(CANARY_LEAST_SETTLED);

    const read = await readNow(
      readerSettling((arm) => settledAs(arm === 'variant')),
      canary.canaryId,
    );

    expect([read.current, read.end?.because]).toEqual(['failed', 'worse']);
    await eventually(
      async () =>
        (await pullRequestRow(pullRequest.id))?.closedBecause ===
        'canary-failed',
      WITHIN,
    );
    expect(await variantAtBuild()).toBeNull();

    await eventually(async () => {
      await app.get(CloseStaleConfigPullRequests).processDue();
      return (await pullRequestRow(pullRequest.id))?.state === 'closed';
    }, WITHIN);
    expect((await pullRequestRow(pullRequest.id))?.closedBecause).toBe(
      'canary-failed',
    );
    expect(github.comments).toContainEqual({
      number: pullRequest.number,
      body: CANARY_FAILED_COMMENT,
    });
    await eventually(async () => {
      const schedule = await scheduleOf({
        app,
        db,
        lineId: DELIVERY,
        stationId: BUILD,
      });

      return schedule?.rejected.includes(pullRequest.proposing) ?? false;
    }, WITHIN);
    await eventually(
      async () =>
        (await teamNotices()).some((each) =>
          each.headline.startsWith('The canary failed'),
        ),
      WITHIN,
    );
  }, 180_000);

  it('passes once the arms are clear, and merges the pull request when the line says so', async () => {
    await canaryOn({ share: 0.3, onPass: 'merge' });
    const pullRequest = await anOpenPullRequest('Build it, and test it.');
    const canary = await started(pullRequest.id);
    const many = Array.from({ length: 3_000 }, (_, at) => ({
      runId: `run_${canary.canaryId}_${at}`,
      taskId: `task_${at}`,
      arm: at % 10 < 3 ? ('variant' as const) : ('live' as const),
    }));

    const read = await readNow(
      readerSettling(() => settledAs(false), { of: async () => many }),
      canary.canaryId,
    );

    expect([read.current, read.end?.because]).toEqual(['passed', 'no-worse']);
    await eventually(
      async () =>
        github.merged.some(
          (each) =>
            each.number === pullRequest.number &&
            each.head === `commit_${pullRequest.number}`,
        ),
      WITHIN,
    );
    expect(await variantAtBuild()).toBeNull();
    expect((await canaryRead(canary.canaryId)).decision).toBe('pass');
  });

  it('suggests the merge by default, and only says so', async () => {
    await canaryOn({ share: 0.3 });
    const pullRequest = await anOpenPullRequest('Build it, test it first.');
    const canary = await started(pullRequest.id);
    const many = Array.from({ length: 3_000 }, (_, at) => ({
      runId: `run_${canary.canaryId}_${at}`,
      taskId: `task_${at}`,
      arm: at % 10 < 3 ? ('variant' as const) : ('live' as const),
    }));

    await readNow(
      readerSettling(() => settledAs(false), { of: async () => many }),
      canary.canaryId,
    );

    await eventually(
      async () =>
        (await teamNotices()).some(
          (each) =>
            each.headline ===
            'The canary passed: merge the config pull request',
        ),
      WITHIN,
    );
    expect(
      github.merged.some((each) => each.number === pullRequest.number),
    ).toBe(false);
    expect((await pullRequestRow(pullRequest.id))?.state).toBe('opened');
  });

  it('starts when a person approves the pull request on GitHub, runs one per station, and stops when asked', async () => {
    await canaryOn({ share: 0.3 });
    const pullRequest = await anOpenPullRequest('Build it, check twice.');
    const approved: ReviewSubmittedIntegrationEvent = {
      kind: REVIEW_SUBMITTED,
      workspaceId: team.workspaceId.value,
      pullRequest: `https://github.com/${CONFIG}/pull/${pullRequest.number}`,
      reviewId: 1,
      state: 'approved',
      body: '',
      login: 'octocat',
      byBot: false,
      outside: false,
      submittedAt: new Date().toISOString(),
      commitId: null,
    };

    const fromOutside: ReviewSubmittedIntegrationEvent = {
      ...approved,
      outside: true,
      login: 'passer-by',
    };

    await delivered(fromOutside);

    expect(
      bodyOf<{ items: CanaryRead[] }>(
        await owner().get(`${teamPath()}/canaries`).expect(200),
      ).items.some((each) => each.state === 'running'),
    ).toBe(false);

    await delivered(approved);

    const { items } = bodyOf<{ items: CanaryRead[] }>(
      await owner().get(`${teamPath()}/canaries`).expect(200),
    );
    const running = items.find((each) => each.state === 'running');
    const canaries = app.get(DrizzleCanaryRepository);
    const kept = await canaries.find(CanaryId.of(running?.canaryId ?? ''));

    expect(running?.approvedBy).toBe('review:octocat');
    if (!kept) {
      throw new Error('the approved canary is not kept');
    }
    await expect(
      canaries.add(
        Canary.start({
          id: CanaryId.of(randomUUID()),
          station: kept.station,
          pullRequestId: kept.pullRequestId,
          searchId: kept.searchId,
          candidateId: kept.candidateId,
          basedOn: kept.basedOn,
          proposing: kept.proposing,
          commit: kept.commit,
          plan: kept.plan,
          approval: { by: 'review', login: 'someone-else' },
          at: new Date(),
        }),
      ),
    ).rejects.toThrow(CanaryRunningError);

    await owner()
      .post(`${teamPath()}/canaries/${running?.canaryId}/stop`)
      .expect(204);

    expect(await canaryRead(running?.canaryId ?? '')).toMatchObject({
      state: 'stopped',
      ending: 'stopped-by-person',
    });
    await eventually(async () => (await variantAtBuild()) === null, WITHIN);
    await owner()
      .post(`${teamPath()}/canaries/${running?.canaryId}/stop`)
      .expect(409);
    expect((await pullRequestRow(pullRequest.id))?.state).toBe('opened');
  });

  it('stops when the line’s canary is switched off, and refuses to start while it is', async () => {
    await canaryOn({ share: 0.3 });
    const pullRequest = await anOpenPullRequest('Build it, then stop.');
    const canary = await started(pullRequest.id);

    await canaryOn({ enabled: false });

    const read = await readNow(
      readerSettling(() => settledAs(false)),
      canary.canaryId,
    );

    expect([read.current, read.end?.because]).toEqual([
      'stopped',
      'canary-off',
    ]);
    await owner()
      .post(`${teamPath()}/config-pull-requests/${pullRequest.id}/canary`)
      .expect(409);
    await canaryOn({ share: 0.3 });
  });
});
