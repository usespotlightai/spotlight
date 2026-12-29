import { randomUUID } from 'node:crypto';

import { ConfigChangeOutcome } from '@insights/domain/aggregates/config-change-outcome.aggregate';
import {
  type MeasuredRun,
  OUTCOME_WINDOW_RUNS,
} from '@insights/domain/services/change-outcome-verdicts';
import { ConfigChangeOutcomeId } from '@insights/domain/value-objects/config-change-outcome-id.vo';
import { ConfigFingerprint } from '@insights/domain/value-objects/config-fingerprint.vo';
import { DrizzleConfigChangeOutcomeRepository } from '@insights/infrastructure/persistence/drizzle/repositories/config-change-outcome.repository';
import {
  LINE_RESOURCES,
  type LineResourcesPort,
} from '@lines/application/ports/line-resources.port';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import { PatternViews } from '@maintenance/application/services/pattern-views.service';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import { CHANGE_VERDICT_WINDOW_MS } from '@maintenance/domain/services/config-change-verdict';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { DIGEST_PART_SHAPES } from '@maintenance/domain/value-objects/digest-shape';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { DAY_MS } from '@maintenance/domain/value-objects/usage-detector';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import {
  CANARY_PATTERNS,
  type CanaryPatternsPort,
} from '@replays/application/ports/canary-patterns.port';
import {
  CANARY_STATIONS,
  type CanaryStationsPort,
} from '@replays/application/ports/canary-stations.port';
import type { RunSettlementsPort } from '@replays/application/ports/run-settlements.port';
import {
  STATION_SEARCH_REQUESTS,
  type StationSearchRequestsPort,
} from '@replays/application/ports/station-search-requests.port';
import { AdvanceSearches } from '@replays/application/services/advance-searches.service';
import { CanaryBaselines } from '@replays/application/services/canary-baselines.service';
import { OpenConfigPullRequests } from '@replays/application/services/open-config-pull-requests.service';
import { ReadCanaries } from '@replays/application/services/read-canaries.service';
import { StartCanary } from '@replays/application/services/start-canary.service';
import { StationConfigs } from '@replays/application/services/station-configs.service';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { DrizzleCanaryRepository } from '@replays/infrastructure/persistence/drizzle/repositories/canary.repository';
import { DrizzleConfigPullRequestRepository } from '@replays/infrastructure/persistence/drizzle/repositories/config-pull-request.repository';
import { DrizzleSearchRepository } from '@replays/infrastructure/persistence/drizzle/repositories/search.repository';
import {
  PULL_REQUEST_CLOSED,
  type PullRequestClosedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-closed.integration-event';
import {
  PULL_REQUEST_UPDATED,
  type PullRequestUpdatedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-updated.integration-event';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import {
  activeSearchAt,
  cooldownLifted,
  scheduleOf,
} from './support/auto-searches';
import { bodyOf } from './support/body';
import { readNow } from './support/canaries';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import {
  anOriginal,
  app,
  BUILD,
  CONFIG,
  CONFIG_FILE,
  CONFIG_LINE,
  createSet,
  db,
  DELIVERY,
  delivered,
  drained,
  endedSearchRun,
  GITHUB_ID_BASE,
  github,
  judged,
  leasedSearchRun,
  openSearchFlow,
  PROMPT_FILE,
  proposing,
  replayEnded,
  searchedAt,
  searchRow,
  searchState,
  startSearch,
  team,
  turnedOff,
  WITHIN,
} from './support/search-flow';

// A station busy enough for a canary on no worse to decide in its window.
openSearchFlow((module) =>
  module.overrideProvider(CanaryBaselines).useValue({
    of: async () => ({
      runsPerDay: 400,
      runs: 5_600,
      sentBackOrHeld: { count: 280, of: 5_600 },
      checkFailed: { count: 280, of: 5_600 },
      pattern: null,
    }),
  }),
);

const patterns = () => app.get<PatternRepository>(PATTERNS);

// A station pattern of corrections at the station, filed to a station search as Spotlight files it.
const aSearchedPattern = async (stationId: typeof BUILD): Promise<Pattern> => {
  const memberAt = (task: string) => ({
    correctionId: CorrectionId.of(randomUUID()),
    taskId: TaskId.of(task),
    stationId: StationId.of(stationId),
    at: new Date(Date.now() - 60_000),
    by: 'person' as const,
    revert: false,
  });
  const now = new Date();
  const surfaced = Pattern.ofCorrection({
    id: PatternId.of(randomUUID()),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    lineId: LineId.of(DELIVERY),
    key: randomUUID(),
    summary: 'Builds drain the queue out of order',
    type: 'station',
    member: memberAt('task_1'),
    surfaces: true,
  })
    .joined(memberAt('task_1'), true)
    .joined(memberAt('task_2'), true);
  const filed = surfaced
    .claimedForSearch(now)
    .filedToSearch(now, new Date(now.getTime() + 1));

  await patterns().add(filed);

  return filed;
};

// A run of the station that ended then, as the insights read model counts it.
const ranAt = (
  stationId: typeof BUILD,
  endedAt: Date,
  runId = `run_${randomUUID()}`,
) =>
  db.insert(schema.runFact).values({
    runId,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    lineId: DELIVERY,
    stationId,
    taskId: `task_${randomUUID()}`,
    harness: 'claude-code',
    model: 'claude-sonnet-4-5',
    effort: 'medium',
    repositories: [],
    skills: [],
    fingerprint: 'fp',
    agentFingerprint: 'fp',
    startedAt: endedAt,
    endedAt,
    beganAt: endedAt,
    queuedMs: 0,
    runningMs: 0,
    endedAs: 'completed',
    ending: 'completed',
    resolution: 'other',
    ran: true,
    ranAConfig: false,
    runNumber: 1,
    asked: false,
    usageRecorded: true,
    steps: 1,
    errors: 0,
    changedLines: 0,
    tools: { servers: [], skillsRead: [] },
    dismissals: [],
    memories: {
      briefed: [],
      cut: [],
      read: [],
      recalled: [],
      delivered: [],
      cutThenRead: [],
      used: false,
    },
  });

// The stored digest of a run's one attempt, with the tool call that failed in it, if any.
const digested = (
  runId: string,
  at: Date,
  failed: { readonly tool: string; readonly error: string } | null,
) =>
  db.insert(schema.runDigest).values({
    runId,
    attempt: 1,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    taskId: `task_${randomUUID()}`,
    recordedAt: at,
    state: 'digested',
    shape: DIGEST_PART_SHAPES.failures,
    failures: failed
      ? [
          {
            tool: failed.tool,
            command: null,
            errorKind: failed.error,
            errorLine: failed.error,
            calls: 1,
            at: at.toISOString(),
            output: failed.error,
            stepsAfter: 4,
            costAfter: null,
          },
        ]
      : [],
    digestedAt: at,
  });

const patternOf = async (pattern: Pattern): Promise<Pattern> => {
  const found = await patterns().find(pattern.id);

  if (!found) {
    throw new Error(`pattern ${pattern.id.value} is gone`);
  }

  return found;
};

// Asks the active search of the station for the pattern, as the routes of maintenance do.
const asked = async (pattern: Pattern, stationId: typeof BUILD) => {
  const outcome = await app
    .get<StationSearchRequestsPort>(STATION_SEARCH_REQUESTS)
    .request({
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      lineId: DELIVERY,
      stationId,
      requester: null,
      name: `pattern-${pattern.id.value}`,
      hypothesis: 'Draining the queue in order stops the stall.',
    });

  expect(outcome.outcome).toBe('joined');
};

const writtenAt = async (stationId: typeof BUILD) => {
  const row = firstOf(
    await db
      .select({ key: schema.station.key })
      .from(schema.station)
      .where(eq(schema.station.id, stationId)),
  );
  const record = await app
    .get<LineResourcesPort>(LINE_RESOURCES)
    .withId(LineId.of(DELIVERY));
  const station = record?.definition.stations.find(
    (each) => each.key === row?.key,
  );

  if (!station) {
    throw new Error(`station ${stationId} is not written`);
  }

  return station;
};

const finishedWith = async (
  search: { id: string; seedReplayId: string },
  stationId: typeof BUILD,
  prompt: string,
): Promise<void> => {
  await drained(() => ({ score: 2, cost: 0.1 }));
  expect(await replayEnded(search.seedReplayId)).toBe('finished');

  const agent = await leasedSearchRun(search.id, 1);
  const station = await writtenAt(stationId);
  const proposed = bodyOf<{ replayId: string }>(
    await proposing(agent, {
      name: `in-order-${randomUUID().slice(0, 6)}`,
      hypothesis: 'Draining in order stops the stall.',
      station: { ...station, prompt },
    }).expect(201),
  );

  await endedSearchRun(agent);
  await drained(() => ({ score: 5, cost: 0.1 }));
  expect(await replayEnded(proposed.replayId)).toBe('finished');
  await eventually(async () => {
    await app.get(AdvanceSearches).processDue();
    return (await searchRow(search.id))?.heldOut.length === 1;
  }, WITHIN);
  await drained(() => ({ score: 5, cost: 0.1 }));
  await eventually(async () => {
    await judged();
    return (await searchState(search.id)) === 'finished';
  }, WITHIN);
};

const openedFor = async (searchId: string) =>
  eventually(async () => {
    await app.get(OpenConfigPullRequests).processDue();
    const row = firstOf(
      await db
        .select()
        .from(schema.configPullRequest)
        .where(eq(schema.configPullRequest.searchId, searchId)),
    );

    return row?.state === 'opened' ? row : null;
  }, WITHIN);

const closedOnGitHub = (number: number, merged: boolean, at: Date) => {
  const closed: PullRequestClosedIntegrationEvent = {
    kind: PULL_REQUEST_CLOSED,
    workspaceId: team.workspaceId.value,
    pullRequest: `https://github.com/${CONFIG}/pull/${number}`,
    repository: CONFIG,
    gitHubId: GITHUB_ID_BASE + number,
    closedAt: at.toISOString(),
    ...(merged
      ? { merged: true, mergeCommit: `merge_${number}` }
      : { merged: false, mergeCommit: null }),
  };

  return delivered(closed);
};

// A test that failed halfway leaves its search and its pull request behind, and Spotlight would refuse the search of the next test.
const stationFreed = async (stationId: typeof BUILD): Promise<void> => {
  const active = await activeSearchAt(searchedAt(stationId));

  if (active) {
    await turnedOff(active.id);
  }

  await eventually(async () => {
    await app.get(OpenConfigPullRequests).processDue();
    const left = firstOf(
      await db
        .select()
        .from(schema.configPullRequest)
        .where(
          and(
            eq(schema.configPullRequest.stationId, stationId),
            eq(schema.configPullRequest.open, true),
          ),
        ),
    );

    if (left?.state === 'opened') {
      await closedOnGitHub(left.number ?? 0, false, new Date());
    }

    return left === undefined;
  }, WITHIN);
};

afterEach(async ({ task }) => {
  if (task.result?.state === 'fail') {
    await stationFreed(BUILD);
  }
}, 150_000);

const revertedOnGitHub = (number: number, revert: number, at: Date) => {
  const updated: PullRequestUpdatedIntegrationEvent = {
    kind: PULL_REQUEST_UPDATED,
    workspaceId: team.workspaceId.value,
    pullRequest: `https://github.com/${CONFIG}/pull/${number}`,
    repository: CONFIG,
    number,
    title: 'Drain the build queue in order',
    author: 'spotlight[bot]',
    authorIsBot: true,
    branch: 'spotlight/search',
    additions: 1,
    deletions: 1,
    changedFiles: 1,
    openedAt: at.toISOString(),
    state: 'merged',
    closedAt: at.toISOString(),
    updatedAt: at.toISOString(),
    readyForReviewAt: at.toISOString(),
    draftPeriods: [],
    reviews: [],
    reviewComments: 0,
    botComments: [],
    threads: [],
    isRevert: false,
    revertedBy: `https://github.com/${CONFIG}/pull/${revert}`,
    revertedBecause: 'Builds stalled more after it.',
    version: 2,
  };

  return delivered(updated);
};

const searchedAndOpened = async (
  pattern: Pattern,
  stationId: typeof BUILD,
  prompt = 'Build it, draining in order.\n',
) => {
  // The test before may have rejected or reverted a config; each test searches afresh.
  await cooldownLifted({ db, stationId });

  const originals = [];

  for (let each = 0; each < 17; each += 1) {
    originals.push(await anOriginal(stationId));
  }

  await createSet(originals, stationId);

  const search = await startSearch(
    { iterations: 1, ceiling: 60, objective: 'success', requestsPerDay: 10 },
    stationId,
  );

  await asked(pattern, stationId);
  await finishedWith(search, stationId, prompt);

  return openedFor(search.id);
};

describe('a pattern follows the config pull request of its search (B2)', () => {
  it('is fixing from the merge with the change to check once its search’s config pull request merged, records a before/after verdict four weeks on, then goes back to the team when a person reverts it', async () => {
    github.files.set(CONFIG_FILE, CONFIG_LINE);
    github.files.set(PROMPT_FILE, 'Build it.');

    const pattern = await aSearchedPattern(BUILD);

    expect((await patternOf(pattern)).awaitsConfigChange).toBe(true);

    const opened = await searchedAndOpened(pattern, BUILD);
    const number = opened.number ?? 0;
    const mergedAt = new Date(Date.now() - 1_000);

    expect((await patternOf(pattern)).awaitsConfigChange).toBe(true);
    // Until the merge, the pattern links the pull request its search opened (R10-28).
    expect(
      await eventually(async () => {
        await app.get(FollowThrough).searchSettled(team.workspaceId);
        return (await patternOf(pattern)).searchPullRequest?.value ?? null;
      }, WITHIN),
    ).toBe(opened.url);

    await closedOnGitHub(number, true, mergedAt);

    const fixing = await eventually(async () => {
      const read = await patternOf(pattern);

      return read.searchFix ? read : null;
    }, WITHIN);

    expect(fixing.searchPullRequest).toBeNull();
    expect(fixing).toMatchObject({
      state: 'fixing',
      fixingSince: mergedAt,
      searchFix: {
        pullRequest: { value: opened.url },
        mergedAt,
        verdict: null,
      },
      configFix: { mergedAt, files: ['delivery.tf'], unappliedAt: null },
      history: { filed: 1, merged: 1, closed: 0 },
    });

    // While the verdict is due, the pattern says why it can take the whole window (DOP-28).
    expect(
      firstOf(await app.get(PatternViews).summaries([fixing]))?.verdictWait,
    ).toEqual({
      pullRequest: opened.url,
      mergedAt: mergedAt.toISOString(),
      verdictBy: new Date(
        mergedAt.getTime() + CHANGE_VERDICT_WINDOW_MS,
      ).toISOString(),
      says: 'The change merged, but Spotlight has not seen the station take it yet. It reaches the runs only when a person applies the Terraform of the line. Spotlight judges it on runs after that, up to 28 days after the merge.',
    });

    // Four weeks on, before any revert, the sweep records a verdict on the change from the corrections before and after the merge.
    const later = new Date(mergedAt.getTime() + CHANGE_VERDICT_WINDOW_MS + 1);
    const clock = app.get<{ now: () => Date }>(CLOCK);
    const now = clock.now.bind(clock);

    clock.now = () => later;
    try {
      await app.get(FollowThrough).processDue();
    } finally {
      clock.now = now;
    }

    // Nobody applied the change, so the station never took it: nothing was compared, and with no run since the merge the pattern stays fixing.
    expect(await patternOf(pattern)).toMatchObject({
      state: 'fixing',
      searchFix: {
        takenAt: null,
        verdict: { kind: 'not-exercised', take: 'not-seen' },
      },
    });
    const ended = firstOf(
      await app.get(PatternViews).summaries([await patternOf(pattern)]),
    );

    expect(ended?.verdictWait).toBeNull();
    // The ended verdict stays on the view (DOP-51).
    expect(ended?.changeVerdict).toMatchObject({
      pullRequest: opened.url,
      mergedAt: mergedAt.toISOString(),
      endedAt: later.toISOString(),
      outcome: 'not-exercised',
      counts: 'pattern',
      before: null,
      after: null,
      afterDays: 28,
      says: 'Not exercised: Spotlight had not seen the station take the change 28 days after it merged, so it could not tell whether it helped.',
    });

    await revertedOnGitHub(number, number + 100, new Date());

    const reverted = await eventually(async () => {
      const read = await patternOf(pattern);

      return read.state === 'surfaced' ? read : null;
    }, WITHIN);

    expect(reverted).toMatchObject({
      route: null,
      searchFix: null,
      fixRevert: {
        by: { value: `https://github.com/${CONFIG}/pull/${number + 100}` },
        reason: 'Builds stalled more after it.',
        fix: { value: opened.url },
      },
      history: { filed: 1, merged: 0, closed: 1 },
    });
    expect(reverted.searchesAutomatically(new Date())).toBe(false);
    expect(
      firstOf(
        await db
          .select()
          .from(schema.configPullRequest)
          .where(eq(schema.configPullRequest.id, opened.id)),
      ),
    ).toMatchObject({
      state: 'merged',
      mergedAt,
      revertedBy: `https://github.com/${CONFIG}/pull/${number + 100}`,
    });
    // The station does not take the reverted config again against the config it went back to (C1).
    await eventually(
      async () =>
        (
          await scheduleOf({ app, db, lineId: DELIVERY, stationId: BUILD })
        )?.rejected.includes(opened.proposing ?? '') ?? false,
      WITHIN,
    );
  }, 600_000);

  it('records a decisive drop on the hourly sweep days after the merge, per run of the station, rather than four weeks on (DOP-23)', async () => {
    // Far enough ahead that no other run of the station falls in its windows.
    const mergedAt = new Date(Date.now() + 120 * DAY_MS);
    const seenAt = (at: Date) => ({
      correctionId: CorrectionId.of(randomUUID()),
      taskId: TaskId.of(`task_${randomUUID()}`),
      stationId: StationId.of(BUILD),
      at,
      by: 'person' as const,
      revert: false,
    });
    const now = new Date();
    let seen = Pattern.ofCorrection({
      id: PatternId.of(randomUUID()),
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      lineId: LineId.of(DELIVERY),
      key: randomUUID(),
      summary: 'Builds call a skill the station does not have',
      type: 'station',
      member: seenAt(new Date(mergedAt.getTime() - 2 * DAY_MS)),
      surfaces: true,
    });

    for (let each = 1; each < 16; each += 1) {
      seen = seen.joined(
        seenAt(new Date(mergedAt.getTime() - 2 * DAY_MS + each * 60_000)),
        true,
      );
    }

    const merged = seen
      .claimedForSearch(now)
      .filedToSearch(now, new Date(now.getTime() + 1))
      .configChangeMerged({
        pullRequest: PullRequestUrl.of(
          `https://github.com/${CONFIG}/pull/${GITHUB_ID_BASE + 9_252}`,
        ),
        files: null,
        mergedAt,
        basedOn: null,
        fingerprint: 'config_fix',
        takenAt: mergedAt,
      });

    await patterns().add(merged);

    // Every run before the merge showed it; none of the 20 after it did.
    for (let each = 0; each < 16; each += 1) {
      await ranAt(
        BUILD,
        new Date(mergedAt.getTime() - 2 * DAY_MS + each * 60_000),
      );
    }
    for (let each = 0; each < 20; each += 1) {
      await ranAt(BUILD, new Date(mergedAt.getTime() + (each + 1) * 3_600_000));
    }

    const clock = app.get<{ now: () => Date }>(CLOCK);
    const real = clock.now.bind(clock);
    const sweptAt = async (at: Date) => {
      clock.now = () => at;
      try {
        await app.get(FollowThrough).processDue();
      } finally {
        clock.now = real;
      }
    };

    // Before the runs had a week to be corrected, nothing is decided.
    await sweptAt(new Date(mergedAt.getTime() + 2 * DAY_MS));

    expect((await patternOf(merged)).searchFix?.verdict).toBeNull();

    await sweptAt(new Date(mergedAt.getTime() + 9 * DAY_MS));

    expect((await patternOf(merged)).searchFix?.verdict).toMatchObject({
      kind: 'helped',
      confidence: 'medium',
      before: { count: 16, runs: 16 },
      after: { count: 0, runs: 20 },
      pValue: null,
      afterDays: 9,
    });
  }, 300_000);

  it('judges a failing tool call that showed on every run before the merge and on none after as helped early, on the signal a replay gate scores (DOP-25)', async () => {
    const mergedAt = new Date(Date.now() + 200 * DAY_MS);
    const error = 'Unknown skill: api-contract-check';
    const failed = { tool: 'Skill', error };
    const now = new Date();
    const surfaced = Pattern.ofFinding({
      id: PatternId.of(randomUUID()),
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      lineId: LineId.of(DELIVERY),
      finding: UsageFinding.of({
        detector: 'failing-tool-call',
        stationId: StationId.of(BUILD),
        subject: JSON.stringify(['Skill', null, error]),
        summary: `Runs fail Skill on 16 tasks: ${error}`,
        proposal: 'Fix what makes Skill fail in the runs',
        measure: { value: 16, threshold: 3, unit: 'tasks', currency: null },
        runs: 16,
        tasks: 16,
        from: new Date(mergedAt.getTime() - 2 * DAY_MS),
        to: new Date(mergedAt.getTime() - DAY_MS),
        agentFingerprint: null,
        facts: [],
        examples: [],
        namedTasks: [],
      }),
      now,
      surfaces: true,
    });
    const merged = surfaced
      .claimedForSearch(now)
      .filedToSearch(now, new Date(now.getTime() + 1))
      .configChangeMerged({
        pullRequest: PullRequestUrl.of(
          `https://github.com/${CONFIG}/pull/${GITHUB_ID_BASE + 9_253}`,
        ),
        files: null,
        mergedAt,
        basedOn: null,
        fingerprint: 'config_fix',
        takenAt: mergedAt,
      });

    await patterns().add(merged);

    // Every run before the merge failed the call; none of the 20 after it did.
    for (let each = 0; each < 16; each += 1) {
      const runId = `run_${randomUUID()}`;
      const at = new Date(mergedAt.getTime() - DAY_MS - each * 60_000);

      await ranAt(BUILD, at, runId);
      await digested(runId, at, failed);
    }
    for (let each = 0; each < 20; each += 1) {
      const runId = `run_${randomUUID()}`;
      const at = new Date(mergedAt.getTime() + (each + 1) * 3_600_000);

      await ranAt(BUILD, at, runId);
      await digested(runId, at, null);
    }

    const clock = app.get<{ now: () => Date }>(CLOCK);
    const real = clock.now.bind(clock);
    const sweptAt = async (at: Date) => {
      clock.now = () => at;
      try {
        await app.get(FollowThrough).processDue();
      } finally {
        clock.now = real;
      }
    };

    // Five hours on, five clean runs are too few to tell.
    await sweptAt(new Date(mergedAt.getTime() + 5.5 * 3_600_000));

    expect((await patternOf(merged)).searchFix).toMatchObject({
      verdict: null,
      before: { count: 16, runs: 16 },
    });

    await sweptAt(new Date(mergedAt.getTime() + 2 * DAY_MS));

    expect((await patternOf(merged)).searchFix?.verdict).toMatchObject({
      kind: 'helped',
      confidence: 'medium',
      before: { count: 16, runs: 16 },
      after: { count: 0, runs: 20 },
      pValue: null,
      afterDays: 2,
    });
  }, 300_000);

  it('watches a person-merged removal of an unused skill for harm on Insights’ outcome of the change, and suggests a revert once Insights measured the station worse (DOP-44, R11-P3-35)', async () => {
    const mergedAt = new Date(Date.now() + 300 * DAY_MS);
    const now = new Date();
    const pullRequest = PullRequestUrl.of(
      `https://github.com/${CONFIG}/pull/${GITHUB_ID_BASE + 9_254}`,
    );
    const surfaced = Pattern.ofFinding({
      id: PatternId.of(randomUUID()),
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      lineId: LineId.of(DELIVERY),
      finding: UsageFinding.of({
        detector: 'unused-skill',
        stationId: StationId.of(BUILD),
        subject: 'deploy-runbook',
        summary: 'Builds never load the deploy-runbook skill',
        proposal: 'Remove the deploy-runbook skill',
        measure: { value: 40, threshold: 20, unit: 'runs', currency: null },
        runs: 40,
        tasks: 40,
        from: new Date(mergedAt.getTime() - 12 * DAY_MS),
        to: new Date(mergedAt.getTime() - 10 * DAY_MS),
        agentFingerprint: null,
        facts: [],
        examples: [],
        namedTasks: [],
      }),
      now,
      surfaces: true,
    });
    const merged = surfaced
      .claimedForSearch(now)
      .filedToSearch(now, new Date(now.getTime() + 1))
      .configChangeMerged({
        pullRequest,
        files: null,
        mergedAt,
        basedOn: null,
        fingerprint: null,
        takenAt: null,
      });

    await patterns().add(merged);

    expect(
      firstOf(await app.get(PatternViews).summaries([merged]))?.verdictWait
        ?.says,
    ).toContain('for Insights to measure the station');

    const clock = app.get<{ now: () => Date }>(CLOCK);
    const real = clock.now.bind(clock);
    const sweptAt = async (at: Date) => {
      clock.now = () => at;
      try {
        await app.get(FollowThrough).processDue();
      } finally {
        clock.now = real;
      }
    };

    // Insights has no outcome of the change yet, so the watch says nothing.
    await sweptAt(new Date(mergedAt.getTime() + 5.5 * 3_600_000));

    expect((await patternOf(merged)).searchFix?.verdict).toBeNull();

    // Insights closes the change's outcome: every run after it was sent back, none before it.
    const measuredAt = (index: number, sentBack: boolean): MeasuredRun => ({
      runId: RunId.of(
        `run_${sentBack ? 'after' : 'before'}_${index}_${randomUUID()}`,
      ),
      beganAt: new Date(
        mergedAt.getTime() + (sentBack ? index + 1 : -(index + 1)) * 3_600_000,
      ),
      size: 'small',
      followUps: 0,
      sentBackOrHeld: sentBack,
      succeeded: !sentBack,
      cost: { amount: 1, currency: 'USD' },
      asked: false,
      runTimeMs: 20_000,
    });
    const after = Array.from({ length: OUTCOME_WINDOW_RUNS }, (_, index) =>
      measuredAt(index, true),
    );
    const first = present(firstOf(after));
    const outcome = ConfigChangeOutcome.opened({
      id: ConfigChangeOutcomeId.of(randomUUID()),
      station: {
        workspaceId: team.workspaceId,
        teamId: team.teamId,
        lineId: LineId.of(DELIVERY),
        stationId: StationId.of(BUILD),
      },
      change: {
        before: ConfigFingerprint.of('a'.repeat(64)),
        after: ConfigFingerprint.of('b'.repeat(64)),
        firstRunId: first.runId,
        tookEffectAt: first.beganAt,
      },
      pullRequest,
      commit: null,
    }).measured(
      {
        before: Array.from({ length: OUTCOME_WINDOW_RUNS }, (_, index) =>
          measuredAt(index, false),
        ),
        restored: [],
        after: after.map((each) => ({
          runId: each.runId,
          beganAt: each.beganAt,
          measured: each,
          waitsUntil: null,
        })),
        superseded: false,
      },
      new Date(mergedAt.getTime() + DAY_MS),
    );

    expect(outcome.worse).toBe(true);
    // Only the stored outcome matters here, not Insights' own notices of it.
    outcome.pullEvents();
    await app.get(DrizzleConfigChangeOutcomeRepository).add(outcome);

    await sweptAt(new Date(mergedAt.getTime() + 2 * DAY_MS));

    const judged = await patternOf(merged);

    expect(judged.searchFix?.verdict).toMatchObject({
      kind: 'worse',
      counts: 'station-outcome',
      before: null,
      after: null,
      measured: {
        worseOn: ['sent-back-or-held-rate'],
        runsBefore: OUTCOME_WINDOW_RUNS,
        runsAfter: OUTCOME_WINDOW_RUNS,
      },
    });
    expect(judged.state).toBe(merged.state);
    expect(
      firstOf(await app.get(PatternViews).summaries([judged]))?.changeVerdict,
    ).toMatchObject({
      outcome: 'harm',
      counts: 'station-outcome',
      says: `Harm found: Insights measured the station's ${OUTCOME_WINDOW_RUNS} runs after the change against ${OUTCOME_WINDOW_RUNS} runs before, worse on sent-back-or-held-rate. Spotlight suggested reverting it.`,
    });
  }, 300_000);

  it('ends a harm watch that saw no run after the change as not exercised, and keeps saying so on the pattern (DOP-51)', async () => {
    const mergedAt = new Date(Date.now() + 600 * DAY_MS);
    const now = new Date();
    const merged = Pattern.ofFinding({
      id: PatternId.of(randomUUID()),
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      lineId: LineId.of(DELIVERY),
      finding: UsageFinding.of({
        detector: 'unused-skill',
        stationId: StationId.of(BUILD),
        subject: 'release-notes',
        summary: 'Builds never load the release-notes skill',
        proposal: 'Remove the release-notes skill',
        measure: { value: 30, threshold: 20, unit: 'runs', currency: null },
        runs: 30,
        tasks: 30,
        from: new Date(mergedAt.getTime() - 12 * DAY_MS),
        to: new Date(mergedAt.getTime() - 10 * DAY_MS),
        agentFingerprint: null,
        facts: [],
        examples: [],
        namedTasks: [],
      }),
      now,
      surfaces: true,
    })
      .claimedForSearch(now)
      .filedToSearch(now, new Date(now.getTime() + 1))
      .configChangeMerged({
        pullRequest: PullRequestUrl.of(
          `https://github.com/${CONFIG}/pull/${GITHUB_ID_BASE + 9_255}`,
        ),
        files: null,
        mergedAt,
        basedOn: null,
        fingerprint: null,
        takenAt: null,
      });

    await patterns().add(merged);

    // Runs before the merge, none after it.
    for (let each = 0; each < 5; each += 1) {
      await ranAt(
        BUILD,
        new Date(mergedAt.getTime() - 3 * DAY_MS - each * 60_000),
        `run_${randomUUID()}`,
      );
    }

    const clock = app.get<{ now: () => Date }>(CLOCK);
    const real = clock.now.bind(clock);
    const endedAt = new Date(mergedAt.getTime() + CHANGE_VERDICT_WINDOW_MS + 1);

    clock.now = () => endedAt;
    try {
      await app.get(FollowThrough).processDue();
    } finally {
      clock.now = real;
    }

    const judged = await patternOf(merged);

    expect(judged.searchFix?.verdict).toMatchObject({
      kind: 'not-exercised',
      counts: 'station-outcome',
      before: null,
      after: null,
    });

    const view = firstOf(await app.get(PatternViews).summaries([judged]));

    expect(view?.verdictWait).toBeNull();
    expect(view?.changeVerdict).toEqual({
      pullRequest: `https://github.com/${CONFIG}/pull/${GITHUB_ID_BASE + 9_255}`,
      mergedAt: mergedAt.toISOString(),
      endedAt: endedAt.toISOString(),
      outcome: 'not-exercised',
      confidence: 'low',
      counts: 'station-outcome',
      before: null,
      after: null,
      afterDays: 28,
      says: 'Not exercised: no run at the station in the 28 days after the change, so the harm watch checked nothing.',
    });
  }, 300_000);

  it('goes back to the team with the reason once a person closes its search’s config pull request without merging it', async () => {
    const pattern = await aSearchedPattern(BUILD);
    const opened = await searchedAndOpened(
      pattern,
      BUILD,
      'Build it, draining in strict order.\n',
    );

    await closedOnGitHub(opened.number ?? 0, false, new Date());

    const surfaced = await eventually(async () => {
      const read = await patternOf(pattern);

      return read.state === 'surfaced' ? read : null;
    }, WITHIN);

    expect(surfaced).toMatchObject({
      route: null,
      searchFix: null,
      searchEnd: {
        reason: `A person closed the config pull request ${opened.url} without merging it.`,
      },
      history: { filed: 1, merged: 0, closed: 1 },
    });
    expect(surfaced.searchesAutomatically(new Date())).toBe(false);
  }, 300_000);

  it('follows its search again when a search it had left picked after all, and its config pull request from then on (DOP-21)', async () => {
    const filed = await aSearchedPattern(BUILD);
    const ended = filed.searchEnded(
      'No candidate showed the pattern on significantly fewer of its held-out tasks.',
      new Date(),
    );

    await patterns().save(ended);

    const opened = await searchedAndOpened(
      ended,
      BUILD,
      'Build it, draining in order first.\n',
    );
    const resumed = await eventually(async () => {
      const read = await patternOf(ended);

      return read.state === 'fixing' ? read : null;
    }, WITHIN);

    expect(resumed).toMatchObject({
      route: { kind: 'search' },
      searchEnd: null,
      fixingSince: null,
      history: { filed: 1, merged: 0, closed: 0 },
    });

    await closedOnGitHub(opened.number ?? 0, false, new Date());

    expect(
      await eventually(async () => {
        const read = await patternOf(ended);

        return read.state === 'surfaced' ? read : null;
      }, WITHIN),
    ).toMatchObject({
      searchEnd: {
        reason: `A person closed the config pull request ${opened.url} without merging it.`,
      },
      history: { filed: 1, merged: 0, closed: 1 },
    });
  }, 300_000);

  it('records a failed canary of its search’s pull request as hurt at high confidence, and goes back to the team as Spotlight closes the pull request (C1)', async () => {
    const pattern = await aSearchedPattern(BUILD);
    const opened = await searchedAndOpened(
      pattern,
      BUILD,
      'Build it, draining in canary order.\n',
    );
    const started = await app
      .get(StartCanary)
      .start(ConfigPullRequestId.of(opened.id), {
        by: 'person',
        userId: team.owner,
      });

    if (started.outcome !== 'started') {
      throw new Error(`the canary did not start: ${started.reason}`);
    }

    const runs = Array.from({ length: 80 }, (_, at) => ({
      runId: `run_${started.canary.id.value}_${at}`,
      taskId: `task_${at}`,
      arm: at % 2 === 0 ? ('variant' as const) : ('live' as const),
    }));
    const arms = new Map(runs.map((each) => [each.runId, each.arm]));
    const settlements: RunSettlementsPort = {
      of: async (runIds) =>
        new Map(
          runIds.map((runId) => [
            runId,
            {
              settled: true,
              sentBackOrHeld: arms.get(runId) === 'variant',
              checkFailed: false,
              cost: null,
            },
          ]),
        ),
    };
    const reader = new ReadCanaries(
      app.get(DrizzleCanaryRepository),
      app.get(DrizzleConfigPullRequestRepository),
      app.get<CanaryStationsPort>(CANARY_STATIONS),
      app.get(StationConfigs),
      { of: async () => runs, liveAt: async () => [] },
      settlements,
      app.get(DrizzleSearchRepository),
      app.get<CanaryPatternsPort>(CANARY_PATTERNS),
      app.get<ClockPort>(CLOCK),
      app.get<LoggerPort>(LOGGER),
    );

    const read = await readNow(app, reader, started.canary.id.value);

    expect(read).toMatchObject({
      current: 'failed',
      reading: { patternFrom: 'corrections' },
    });

    const surfaced = await eventually(async () => {
      const found = await patternOf(pattern);

      return found.state === 'surfaced' ? found : null;
    }, WITHIN);

    expect(surfaced.canaryVerdict).toMatchObject({
      pullRequest: { value: opened.url },
      kind: 'hurt',
      confidence: 'high',
    });
    expect(surfaced.searchEnd?.reason).toContain('canary');
  }, 300_000);
});
