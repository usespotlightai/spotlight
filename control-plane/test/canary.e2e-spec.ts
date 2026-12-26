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
import {
  RUN_SETTLEMENTS,
  type RunSettlement,
  type RunSettlementsPort,
} from '@replays/application/ports/run-settlements.port';
import { CanaryBaselines } from '@replays/application/services/canary-baselines.service';
import {
  CANARY_FAILED_COMMENT,
  CloseStaleConfigPullRequests,
} from '@replays/application/services/close-stale-config-pull-requests.service';
import { ReadCanaries } from '@replays/application/services/read-canaries.service';
import { StationConfigs } from '@replays/application/services/station-configs.service';
import { Canary } from '@replays/domain/aggregates/canary.aggregate';
import { CanaryRunningError } from '@replays/domain/exceptions/canary-running.error';
import { CanaryVersionConflictError } from '@replays/domain/exceptions/canary-version-conflict.error';
import type { StationBaseline } from '@replays/domain/services/canary-horizon';
import {
  CANARY_LEAST_SETTLED,
  type CanaryReading,
} from '@replays/domain/services/canary-reading';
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
import { describe, expect, it, vi } from 'vitest';

import { scheduleOf } from './support/auto-searches';
import { bodyOf } from './support/body';
import { readNow } from './support/canaries';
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

// A station busy enough to decide a canary on no worse in its window; a test may read another baseline.
const BUSY: StationBaseline = {
  runsPerDay: 400,
  runs: 5_600,
  sentBackOrHeld: { count: 280, of: 5_600 },
  checkFailed: { count: 280, of: 5_600 },
  pattern: null,
};

let baselineOf: CanaryBaselines['of'] = async () => BUSY;

openSearchFlow((module) =>
  module.overrideProvider(CanaryBaselines).useValue({
    of: (...asked: Parameters<CanaryBaselines['of']>) => baselineOf(...asked),
  }),
);

interface CanaryRead {
  readonly canaryId: string;
  readonly state: string;
  readonly ending: string | null;
  readonly confidence: string | null;
  readonly approvedBy: string;
  readonly pullRequest: {
    readonly url: string;
    readonly number: number;
  } | null;
  readonly share: number;
  readonly aim: string;
  readonly harmMargin: number;
  readonly startedAt: string;
  readonly decidableBy: string;
  readonly endsAt: string;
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

const agentPromptAtBuild = async (): Promise<string | null> =>
  firstOf(
    await db
      .select({ agentPrompt: schema.station.agentPrompt })
      .from(schema.station)
      .where(eq(schema.station.id, BUILD)),
  )?.agentPrompt ?? null;

// A change to the live config that no line event tells of.
const setAgentPrompt = async (agentPrompt: string | null): Promise<void> => {
  await db
    .update(schema.station)
    .set({ agentPrompt })
    .where(eq(schema.station.id, BUILD));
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
      liveAt: async () => [],
    },
    settlements,
    app.get(DrizzleSearchRepository),
    app.get<CanaryPatternsPort>(CANARY_PATTERNS),
    app.get<ClockPort>(CLOCK),
    app.get<LoggerPort>(LOGGER),
  );
};

// Runs enough for a comparison to decide.
const decidingRunsOf = (canaryId: string) =>
  Array.from({ length: 3_000 }, (_, at) => ({
    runId: `run_${canaryId}_${at}`,
    taskId: `task_${at}`,
    arm: at % 10 < 3 ? ('variant' as const) : ('live' as const),
  }));

const settledAs = (sentBackOrHeld: boolean): RunSettlement => ({
  settled: true,
  sentBackOrHeld,
  checkFailed: false,
  cost: { amount: 1, currency: 'USD' },
});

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
      app,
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
    const many = decidingRunsOf(canary.canaryId);

    const read = await readNow(
      app,
      readerSettling(() => settledAs(false), {
        of: async () => many,
        liveAt: async () => [],
      }),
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

  it('merges nothing once the live config changed after the pass, and closes the pull request it made stale (R11-P2-95)', async () => {
    await canaryOn({ share: 0.3, onPass: 'merge' });
    const pullRequest = await anOpenPullRequest('Build it, and test it all.');
    const canary = await started(pullRequest.id);
    const before = await agentPromptAtBuild();
    const stations = app.get<CanaryStationsPort>(CANARY_STATIONS);
    const close = stations.close.bind(stations);
    // The first thing that follows from the pass.
    const changing = vi
      .spyOn(stations, 'close')
      .mockImplementation(async (...closed) => {
        await setAgentPrompt('Build it, as the team says since.');
        await close(...closed);
      });

    try {
      const read = await readNow(
        app,
        readerSettling(() => settledAs(false), {
          of: async () => decidingRunsOf(canary.canaryId),
          liveAt: async () => [],
        }),
        canary.canaryId,
      );

      expect([read.current, read.end?.because]).toEqual(['passed', 'no-worse']);
      await eventually(
        async () =>
          (await teamNotices()).some(
            (each) =>
              each.headline ===
              "The canary passed, but the station's live config changed since, so Spotlight closes the config pull request",
          ),
        WITHIN,
      );
      expect(
        github.merged.some((each) => each.number === pullRequest.number),
      ).toBe(false);
      expect((await pullRequestRow(pullRequest.id))?.closedBecause).toBe(
        'stale',
      );
      await eventually(async () => {
        await app.get(CloseStaleConfigPullRequests).processDue();
        return (await pullRequestRow(pullRequest.id))?.state === 'closed';
      }, WITHIN);
      expect(await canaryRead(canary.canaryId)).toMatchObject({
        state: 'passed',
        ending: 'no-worse',
      });
    } finally {
      changing.mockRestore();
      await setAgentPrompt(before);
    }
  });

  it('suggests the merge by default, and only says so', async () => {
    await canaryOn({ share: 0.3 });
    const pullRequest = await anOpenPullRequest('Build it, test it first.');
    const canary = await started(pullRequest.id);
    const many = decidingRunsOf(canary.canaryId);

    await readNow(
      app,
      readerSettling(() => settledAs(false), {
        of: async () => many,
        liveAt: async () => [],
      }),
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
    expect(running?.pullRequest).toEqual({
      url: `https://github.com/${CONFIG}/pull/${pullRequest.number}`,
      number: pullRequest.number,
    });
    expect(
      (await canaryRead(running?.canaryId ?? '')).pullRequest?.number,
    ).toBe(pullRequest.number);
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
      app,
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
    // The next canary at the station starts once this one's variant is closed. While the canary is off, no variant shows, closed or not.
    await eventually(async () => (await variantAtBuild()) === null, WITHIN);
  });

  it('stops at once when the station’s live config changes in what its pull request writes, says that Spotlight closes it, and starts no other for it (R11-P2-95)', async () => {
    await canaryOn({ share: 0.3 });
    const pullRequest = await anOpenPullRequest('Build it, then rest.');
    const canary = await started(pullRequest.id);
    const agentPrompt = await agentPromptAtBuild();

    expect((await variantAtBuild())?.id).toBe(canary.canaryId);

    await setAgentPrompt('Build it, as the team now says.');
    await app.get(ReadCanaries).lineChanged(LineId.of(DELIVERY));

    expect(await canaryRead(canary.canaryId)).toMatchObject({
      state: 'stopped',
      ending: 'live-changed',
    });
    await eventually(async () => (await variantAtBuild()) === null, WITHIN);
    await eventually(
      async () =>
        (await teamNotices()).some((each) =>
          // Spotlight closes it now, or closed it just before.
          each.headline.startsWith(
            "The canary stopped because the station's live config changed, so Spotlight close",
          ),
        ),
      WITHIN,
    );
    expect((await pullRequestRow(pullRequest.id))?.closedBecause).toBe('stale');
    await owner()
      .post(`${teamPath()}/config-pull-requests/${pullRequest.id}/canary`)
      .expect(409);

    // Closed for good, so that the station has room for the next pull request.
    await eventually(async () => {
      await app.get(CloseStaleConfigPullRequests).processDue();
      return (await pullRequestRow(pullRequest.id))?.state === 'closed';
    }, WITHIN);
    await setAgentPrompt(agentPrompt);
  });

  it('stops a canary whose station’s live config changed while it started, once it hears of the start (R11-P2-95)', async () => {
    await canaryOn({ share: 0.3 });
    const pullRequest = await anOpenPullRequest('Build it, then look again.');
    const stations = app.get<CanaryStationsPort>(CANARY_STATIONS);
    const open = stations.open.bind(stations);
    const changing = vi
      .spyOn(stations, 'open')
      .mockImplementationOnce(async (variant) => {
        const opened = await open(variant);

        await setAgentPrompt('Build it, as the team says meanwhile.');
        return opened;
      });
    const before = await agentPromptAtBuild();

    try {
      const canary = await started(pullRequest.id);

      await eventually(
        async () =>
          (await canaryRead(canary.canaryId)).ending === 'live-changed',
        WITHIN,
      );
      expect((await canaryRead(canary.canaryId)).state).toBe('stopped');
      await eventually(async () => (await variantAtBuild()) === null, WITHIN);
    } finally {
      changing.mockRestore();
      await setAgentPrompt(before);
    }
  });

  it('starts one canary when two ask for it at once, and gives both the same one', async () => {
    await canaryOn({ share: 0.3 });
    const pullRequest = await anOpenPullRequest('Build it, asked twice.');
    const [one, other] = await Promise.all([
      started(pullRequest.id),
      started(pullRequest.id),
    ]);

    expect(other.canaryId).toBe(one.canaryId);
    expect((await variantAtBuild())?.id).toBe(one.canaryId);
    await owner()
      .post(`${teamPath()}/canaries/${one.canaryId}/stop`)
      .expect(204);
    await eventually(async () => (await variantAtBuild()) === null, WITHIN);
  });

  it('leaves the station free when a start dies before its canary is kept, so that the next one starts', async () => {
    await canaryOn({ share: 0.3 });
    const pullRequest = await anOpenPullRequest('Build it, then try again.');
    const stations = app.get<CanaryStationsPort>(CANARY_STATIONS);
    // A server that dies keeps no canary, and closes nothing either.
    const dying = [
      vi
        .spyOn(app.get(DrizzleCanaryRepository), 'add')
        .mockRejectedValueOnce(new Error('the server died')),
      vi
        .spyOn(stations, 'close')
        .mockRejectedValueOnce(new Error('the server died')),
    ];

    try {
      await owner()
        .post(`${teamPath()}/config-pull-requests/${pullRequest.id}/canary`)
        .expect(500);
    } finally {
      dying.forEach((each) => each.mockRestore());
    }

    expect(await variantAtBuild()).toBeNull();

    const canary = await started(pullRequest.id);

    expect((await variantAtBuild())?.id).toBe(canary.canaryId);
    await owner()
      .post(`${teamPath()}/canaries/${canary.canaryId}/stop`)
      .expect(204);
    await eventually(async () => (await variantAtBuild()) === null, WITHIN);
  });

  it('refuses to start where the station’s own volume cannot decide within the window, and says how long it would need', async () => {
    await canaryOn({ share: 0.3 });
    const pullRequest = await anOpenPullRequest('Build it, on a quiet day.');
    const real = new CanaryBaselines(
      app.get<CanaryRunsPort>(CANARY_RUNS),
      app.get<RunSettlementsPort>(RUN_SETTLEMENTS),
      app.get(DrizzleSearchRepository),
      app.get<CanaryPatternsPort>(CANARY_PATTERNS),
      app.get<ClockPort>(CLOCK),
    );

    for (let each = 0; each < 5; each += 1) {
      await dispatched();
    }
    baselineOf = (...asked) => real.of(...asked);

    try {
      const response = await owner().post(
        `${teamPath()}/config-pull-requests/${pullRequest.id}/canary`,
      );

      expect(response.status).toBe(409);
      expect(JSON.stringify(response.body)).toContain('undecidable');
      expect(JSON.stringify(response.body)).toContain('runs a day');
      expect(await variantAtBuild()).toBeNull();
    } finally {
      baselineOf = async () => BUSY;
    }
  });

  describe('aimed at the pattern its search was asked for', () => {
    // Tidepool: 40 runs a day, 5% sent back or held, 4% showing the pattern.
    const TIDEPOOL: StationBaseline = {
      runsPerDay: 40,
      runs: 560,
      sentBackOrHeld: { count: 28, of: 560 },
      checkFailed: { count: 17, of: 560 },
      pattern: { count: 22, of: 560 },
    };

    const endedAs = async (
      canaryId: string,
      decision: CanaryReading['decision'],
      guards: CanaryReading['guards'] = [],
    ) => {
      const canaries = app.get(DrizzleCanaryRepository);
      const canary = await canaries.find(CanaryId.of(canaryId));

      if (!canary) {
        throw new Error(`no canary ${canaryId}`);
      }

      const arm = { runs: 200, settled: 200, costed: 200, spent: 200 };

      const saved = canaries.save(
        canary.read(
          {
            live: arm,
            variant: arm,
            extraCost: 0,
            extraCostAtLeast: 0,
            guards,
            patternFrom: 'signal',
            decision,
          },
          canary.plan.endsAt,
        ),
      );

      // The app's own canary reader may save it in between: end it again then.
      await saved.catch(async (error: unknown) => {
        if (!(error instanceof CanaryVersionConflictError)) {
          throw error;
        }
        await endedAs(canaryId, decision, guards);
      });
    };

    it('plans its window to the station’s volume, says when it can decide, and on a medium-confidence pass only suggests the merge', async () => {
      await canaryOn({ share: 0.3, onPass: 'merge' });
      baselineOf = async () => TIDEPOOL;
      const pullRequest = await anOpenPullRequest(
        'Build it, and stop retrying.',
      );

      try {
        const canary = await started(pullRequest.id);
        const days =
          (Date.parse(canary.decidableBy) - Date.parse(canary.startedAt)) /
          86_400_000;

        expect(canary).toMatchObject({ aim: 'pattern', state: 'running' });
        expect(canary.endsAt).toBe(canary.decidableBy);
        expect(days).toBeGreaterThan(1);
        expect(days).toBeLessThanOrEqual(14);
        expect(canary.harmMargin).toBeGreaterThanOrEqual(0.05);
        expect(canary.harmMargin).toBeLessThanOrEqual(0.1);
        await eventually(
          async () =>
            (await teamNotices()).some((each) =>
              each.headline.includes(
                `decidable in about ${Math.round(days)} days`,
              ),
            ),
          WITHIN,
        );

        await endedAs(canary.canaryId, { kind: 'pass', confidence: 'medium' });

        await eventually(
          async () =>
            (await teamNotices()).some((each) =>
              each.headline.startsWith(
                'The canary passed at medium confidence',
              ),
            ),
          WITHIN,
        );
        expect(await canaryRead(canary.canaryId)).toMatchObject({
          state: 'passed',
          ending: 'likely-improved',
          confidence: 'medium',
        });
        expect(
          github.merged.some((each) => each.number === pullRequest.number),
        ).toBe(false);
        expect((await pullRequestRow(pullRequest.id))?.state).toBe('opened');
      } finally {
        baselineOf = async () => BUSY;
      }
    });

    it('ends inconclusive when the pattern did not clearly go down, leaves its pull request open with the rates and how long a canary would need, and runs the whole window again or as long as asked', async () => {
      await canaryOn({ share: 0.3 });
      baselineOf = async () => TIDEPOOL;
      const pullRequest = await anOpenPullRequest('Build it, retry less.');

      try {
        const canary = await started(pullRequest.id);

        // Halved: 4% of live's runs against 2% of the new config's.
        await endedAs(canary.canaryId, { kind: 'pattern-unclear' }, [
          {
            guard: 'pattern',
            live: { count: 16, of: 400 },
            variant: { count: 3, of: 160 },
            difference: 3 / 160 - 16 / 400,
            lower: -0.06,
            upper: 0.02,
            upperAtEnd: 0.005,
          },
        ]);

        expect(await canaryRead(canary.canaryId)).toMatchObject({
          state: 'inconclusive',
          ending: 'pattern-unclear',
          confidence: 'medium',
        });
        await eventually(
          async () =>
            (await teamNotices()).some(
              (each) =>
                each.headline.startsWith(
                  'The canary ended before the pattern clearly went down',
                ) &&
                each.points.some((point) => point.includes('2% of 160')) &&
                each.points.some((point) => /about \d+ days/.test(point)),
            ),
          WITHIN,
        );
        await app.get(CloseStaleConfigPullRequests).processDue();
        expect((await pullRequestRow(pullRequest.id))?.state).toBe('opened');
        expect(
          (
            await scheduleOf({ app, db, lineId: DELIVERY, stationId: BUILD })
          )?.rejected.includes(pullRequest.proposing) ?? false,
        ).toBe(false);
        expect(await variantAtBuild()).toBeNull();

        const again = await started(pullRequest.id);

        expect(
          (Date.parse(again.endsAt) - Date.parse(again.startedAt)) / 86_400_000,
        ).toBe(14);
        await owner()
          .post(`${teamPath()}/canaries/${again.canaryId}/stop`)
          .expect(204);
        await eventually(async () => (await variantAtBuild()) === null, WITHIN);
        await owner()
          .post(`${teamPath()}/config-pull-requests/${pullRequest.id}/canary`)
          .send({ days: 15 })
          .expect(409);
        await owner()
          .post(`${teamPath()}/config-pull-requests/${pullRequest.id}/canary`)
          .send({ days: 0 })
          .expect(422);

        const longer = bodyOf<CanaryRead>(
          await owner()
            .post(`${teamPath()}/config-pull-requests/${pullRequest.id}/canary`)
            .send({ days: 14 })
            .expect(200),
        );

        expect(longer.canaryId).not.toBe(canary.canaryId);
        expect(
          (Date.parse(longer.endsAt) - Date.parse(longer.startedAt)) /
            86_400_000,
        ).toBe(14);
        await owner()
          .post(`${teamPath()}/canaries/${longer.canaryId}/stop`)
          .expect(204);
      } finally {
        baselineOf = async () => BUSY;
      }
    });
  });
});
