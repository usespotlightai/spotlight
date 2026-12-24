import { randomUUID } from 'node:crypto';

import { CanaryPolicy } from '@lines/domain/value-objects/canary-policy.vo';
import {
  PATTERN_SIGNALS,
  type PatternSignalsPort,
  type RunSignal,
} from '@replays/application/ports/pattern-signals.port';
import {
  SEARCH_OUTCOMES,
  type SearchOutcomesPort,
} from '@replays/application/ports/search-outcomes.port';
import {
  STATION_SEARCH_REQUESTS,
  type StationSearchRequest,
  type StationSearchRequestsPort,
} from '@replays/application/ports/station-search-requests.port';
import { AdvanceSearches } from '@replays/application/services/advance-searches.service';
import { CanaryBaselines } from '@replays/application/services/canary-baselines.service';
import { CollectGateTasks } from '@replays/application/services/collect-gate-tasks.service';
import { OpenConfigPullRequests } from '@replays/application/services/open-config-pull-requests.service';
import { PickSearchCandidates } from '@replays/application/services/pick-search-candidates.service';
import { ReconcileConfigPullRequests } from '@replays/application/services/reconcile-config-pull-requests.service';
import type { StationBaseline } from '@replays/domain/services/canary-horizon';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { canary as canaryTable } from '@replays/infrastructure/persistence/drizzle/schemas/canary.schema';
import type { StoredStationChange } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import { firstOf } from '@shared-kernel/domain/item-at';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { activeSearchAt, policyAt } from './support/auto-searches';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import {
  anOriginal,
  app,
  BUILD,
  CONFIG_FILE,
  CONFIG_LINE,
  createSet,
  db,
  DELIVERY,
  drained,
  endedSearchRun,
  github,
  judged,
  leasedSearchRun,
  liveBlock,
  openSearchFlow,
  oraclesForgotten,
  originalsOf,
  owner,
  PROMPT_FILE,
  proposing,
  replayRow,
  searchedAt,
  searchOf,
  searchRow,
  searchState,
  team,
  teamPath,
  tenTasks,
  type Original,
  WITHIN,
} from './support/search-flow';

// Which runs show the pattern: the live config's replays of these tasks, these live runs, and nothing else.
const showing = {
  seedCandidateId: '',
  tasks: new Set<string>(),
  live: new Set<string>(),
};

const signals: PatternSignalsPort = {
  scored: async (request) => {
    const scored = new Map<string, RunSignal>();

    for (const each of request.runs) {
      const entry = firstOf(
        await db
          .select({ candidateId: schema.replay.candidateId })
          .from(schema.replayEntry)
          .innerJoin(
            schema.replay,
            eq(schema.replay.id, schema.replayEntry.replayId),
          )
          .where(eq(schema.replayEntry.runId, each.runId)),
      );
      const shown = entry
        ? entry.candidateId === showing.seedCandidateId &&
          showing.tasks.has(each.taskId)
        : showing.live.has(each.runId);

      scored.set(each.runId, shown ? 'shown' : 'clear');
    }

    return scored;
  },
};

// A station busy enough for a canary to decide in its window.
const BUSY: StationBaseline = {
  runsPerDay: 400,
  runs: 5_600,
  sentBackOrHeld: { count: 280, of: 5_600 },
  checkFailed: { count: 280, of: 5_600 },
  pattern: null,
};

// A station as quiet as tidepool's, where no canary decides in its window (DOP-16).
const QUIET: StationBaseline = {
  runsPerDay: 25,
  runs: 350,
  sentBackOrHeld: { count: 18, of: 350 },
  checkFailed: { count: 10, of: 350 },
  pattern: null,
};

const baseline = { current: BUSY };

openSearchFlow((module) =>
  module
    .overrideProvider(PATTERN_SIGNALS)
    .useValue(signals)
    .overrideProvider(CanaryBaselines)
    .useValue({ of: async () => baseline.current }),
);

// This world's build station lists no skills, so its unused-skill patterns stand for one it has: the live config still has what they name.
beforeEach(() => {
  vi.spyOn(PatternAim.prototype, 'leavesNothingToRemove').mockReturnValue(
    false,
  );
});

// Only the tests look for gate tasks: a timed look while a test still makes its new tasks would score them clear for good, or probe the first two alone.
beforeEach(() => {
  vi.spyOn(app.get(CollectGateTasks), 'processDue').mockResolvedValue();
});

const briefingOf = (spec: unknown): string =>
  typeof spec === 'object' &&
  spec !== null &&
  'briefing' in spec &&
  typeof spec.briefing === 'string'
    ? spec.briefing
    : '';

const requests = (): StationSearchRequestsPort =>
  app.get<StationSearchRequestsPort>(STATION_SEARCH_REQUESTS);

// Twenty tasks, the first ten the pattern's: the split holds out none of the pattern's, so the others give it its held-out tasks.
const twentyTasks = async (): Promise<Original[]> => {
  const twenty = [...tenTasks];

  while (twenty.length < 20) {
    twenty.push(await anOriginal());
  }

  return twenty;
};

const asked = (
  name: string,
  patternTasks: readonly Original[] = tenTasks,
  forCanary = false,
): StationSearchRequest => {
  return {
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    lineId: DELIVERY,
    stationId: BUILD,
    requester: null,
    name,
    hypothesis: 'The runs at this station call bash, which the harness lacks.',
    pattern: {
      code: forCanary
        ? '{"mode":"unused-skill"}'
        : '{"mode":"failing-tool-call","failure":"f"}',
      shows: forCanary
        ? 'Build never loads the skill release-notes'
        : 'The run calls bash, and the call fails with: No such tool',
      gate: forCanary ? 'no' : 'yes',
      proof: forCanary ? 'canary' : 'replay',
      unused: forCanary ? [{ part: 'skill', name: 'small-pull-requests' }] : [],
      tasks: patternTasks.map((each) => each.taskId),
      runs: patternTasks.map((each) => ({
        runId: each.runId,
        taskId: each.taskId,
      })),
    },
  };
};

const startedFor = async (
  name: string,
  tasks: readonly string[],
  patternTasks: readonly Original[] = tenTasks,
) => {
  expect(await requests().request(asked(name, patternTasks))).toEqual({
    outcome: 'started',
  });

  const started = await activeSearchAt(searchedAt());

  if (!started) {
    throw new Error('Spotlight started no search for the pattern');
  }

  showing.seedCandidateId = started.seedCandidateId;
  showing.tasks = new Set(tasks);
  showing.live = new Set();

  return started;
};

// The score of the seed's replays, and of the candidate's on each original.
interface Scores {
  readonly seed: number;
  readonly candidate: (
    original: string,
    seedOriginals: ReadonlySet<string>,
    heldOut: ReadonlySet<string>,
  ) => number;
}

const OPENS_PICKED = 'replays.open-config-pull-request-of-picked-candidate';

// A station has one config pull request open at a time: a person closes the one the pick before opened.
// The pick's event adds that pull request later, so this first waits until each such event is delivered.
const pickedPullRequestClosed = async () => {
  await eventually(async () => {
    const awaited = await db
      .select({ eventId: schema.eventDelivery.eventId })
      .from(schema.eventDelivery)
      .where(
        and(
          eq(schema.eventDelivery.subscriber, OPENS_PICKED),
          isNull(schema.eventDelivery.deliveredAt),
        ),
      );

    if (awaited.length > 0) {
      return false;
    }

    await app.get(OpenConfigPullRequests).processDue();

    return (
      await db
        .select({ state: schema.configPullRequest.state })
        .from(schema.configPullRequest)
        .where(eq(schema.configPullRequest.stationId, BUILD))
    ).every((each) => each.state !== 'opening');
  }, WITHIN);
  await db
    .update(schema.configPullRequest)
    .set({ state: 'closed', open: false, closedBecause: 'by-person' })
    .where(
      and(
        eq(schema.configPullRequest.stationId, BUILD),
        eq(schema.configPullRequest.open, true),
      ),
    );
};

// Asks for a canary-proof search of an unused skill and runs it to its pick, at a line whose canaries pass as onPass says.
const pickedForCanary = async (
  name: string,
  onPass: 'suggest' | 'merge',
  candidate = 'drop-release-notes',
  changes?: readonly StoredStationChange[],
  scores: Scores = { seed: 3, candidate: () => 3 },
  // The line's monthly search ceiling, and what other canary-aimed searches already hold of the canary month it leaves out.
  month: { readonly ceiling: number; readonly canaryHeld: number } = {
    ceiling: 1_000,
    canaryHeld: 0,
  },
) => {
  await pickedPullRequestClosed();
  await db
    .update(schema.line)
    .set({
      maintenance: {
        enabled: true,
        station: 'build',
        maxOpen: 2,
        file: 'ask',
        search: 'automatic',
        canary: {
          ...CanaryPolicy.DEFAULT.toPrimitives(),
          enabled: true,
          onPass,
        },
      },
    })
    .where(eq(schema.line.id, DELIVERY));

  const twenty = [...tenTasks];

  while (twenty.length < 20) {
    twenty.push(await anOriginal());
  }
  await createSet(twenty);
  // The station has no reading, so this search's seed calibrates and then hands its answers to an oracle replay; an earlier case's oracle would hold the next one back.
  await oraclesForgotten();
  github.files.set(CONFIG_FILE, CONFIG_LINE);
  github.files.set(PROMPT_FILE, 'Build it.');

  const patternTasks = twenty.slice(0, 4);
  // The day's requests are spent: proposing for a canary takes none of them (DOP-12).
  const spent = Array.from({ length: 20 }, () => randomUUID());

  await db
    .update(schema.stationSearchSchedule)
    .set({
      requestDay: new Date().toISOString().slice(0, 10),
      requests: spent,
    })
    .where(eq(schema.stationSearchSchedule.stationId, BUILD));

  // The month's replay searches are spent too: proposing for a canary spends from the canary ceiling (DOP-14).
  await db
    .update(schema.line)
    .set({
      search: {
        enabled: true,
        monthlyCeiling: month.ceiling,
        currency: 'USD',
        ceiling: 60,
        period: '7d',
        onAlert: true,
        cooldown: '1h',
      },
    })
    .where(eq(schema.line.id, DELIVERY));

  const canaryHeldId = randomUUID();
  const searchAdmitted = [
    {
      searchId: randomUUID(),
      amount: month.ceiling,
      currency: 'USD',
      pool: 'search' as const,
      admittedAt: new Date().toISOString(),
    },
    ...(month.canaryHeld > 0
      ? [
          {
            searchId: canaryHeldId,
            amount: month.canaryHeld,
            currency: 'USD',
            pool: 'canary' as const,
            admittedAt: new Date().toISOString(),
          },
        ]
      : []),
  ];

  await db
    .insert(schema.lineSearchBudget)
    .values({
      lineId: DELIVERY,
      month: new Date(
        Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1),
      ),
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      admissions: searchAdmitted,
    })
    .onConflictDoUpdate({
      target: [schema.lineSearchBudget.lineId, schema.lineSearchBudget.month],
      set: {
        admissions: sql`${schema.lineSearchBudget.admissions} || ${JSON.stringify(searchAdmitted)}::jsonb`,
      },
    });

  const requested = await requests().request(asked(name, patternTasks, true));

  await db
    .update(schema.lineSearchBudget)
    .set({
      admissions: sql`(select coalesce(jsonb_agg(each), '[]'::jsonb) from jsonb_array_elements(${schema.lineSearchBudget.admissions}) each where each->>'searchId' <> ${canaryHeldId})`,
    })
    .where(eq(schema.lineSearchBudget.lineId, DELIVERY));

  expect(requested, JSON.stringify(requested)).toEqual({
    outcome: 'started',
  });
  expect(
    firstOf(
      await db
        .select({ requests: schema.stationSearchSchedule.requests })
        .from(schema.stationSearchSchedule)
        .where(eq(schema.stationSearchSchedule.stationId, BUILD)),
    )?.requests,
  ).toEqual(spent);

  const started = await activeSearchAt(searchedAt());

  if (!started) {
    throw new Error('Spotlight started no search for the pattern');
  }

  const seedOriginals = await eventually(async () => {
    const found = new Set(
      (
        await db
          .select({ original: schema.replayEntry.originalRunId })
          .from(schema.replayEntry)
          .where(eq(schema.replayEntry.replayId, started.seedReplay.replayId))
      ).map((each) => each.original),
    );

    return found.size > 0 ? found : null;
  }, WITHIN);

  // The station has no reading, so the seed calibrates it on the whole set, the pattern's tasks too (R10-33).
  expect(seedOriginals.size).toBe(20);
  expect(patternTasks.every((each) => seedOriginals.has(each.runId))).toBe(
    true,
  );
  expect(
    firstOf(
      await db
        .select({
          calibration: schema.replay.calibration,
          runSubset: schema.replay.runSubset,
        })
        .from(schema.replay)
        .where(eq(schema.replay.id, started.seedReplay.replayId)),
    ),
  ).toEqual({ calibration: true, runSubset: null });

  // The runs the search holds out, from its split: a score can tell them from the searched ones.
  const heldOut = new Set(
    (await searchRow(started.id))?.split.heldOut.map((each) => each.runId) ??
      [],
  );

  // It holds out 5 of the seed's 16 tasks, and searches the other 11.
  expect(heldOut.size).toBe(5);

  await drained(() => ({ score: scores.seed, cost: 0.1 }));

  const agent = await leasedSearchRun(started.id, 1);
  const block = await liveBlock();

  bodyOf<{ replayId: string }>(
    await proposing(agent, {
      name: candidate,
      hypothesis: 'The skill is never loaded, so removing it trims the prompt.',
      station: { ...block, prompt: 'Build it, and keep the prompt short.' },
    }).expect(201),
  );

  // Set before the search can pick, so the pull request the pick queues is opened from them.
  if (changes) {
    await db
      .update(schema.replayCandidate)
      .set({ changes: [...changes] })
      .where(
        and(
          eq(schema.replayCandidate.searchId, started.id),
          eq(schema.replayCandidate.name, candidate),
        ),
      );
  }
  await endedSearchRun(agent);
  await eventually(async () => {
    await app.get(AdvanceSearches).processDue();
    await drained((replayId, _repeat, original) =>
      replayId === started.seedReplay.replayId
        ? { score: scores.seed, cost: 0.1 }
        : {
            score: scores.candidate(original, seedOriginals, heldOut),
            cost: 0.1,
          },
    );
    await judged();
    return (await searchState(started.id)) === 'finished';
  }, WITHIN);

  expect(
    await eventually(async () => (await searchOf(started.id)).pick, WITHIN),
  ).toMatchObject({ outcome: 'picked', name: candidate });
  expect((await searchRow(started.id))?.aim).toMatchObject({
    proof: 'canary',
    reproduction: null,
  });

  return started;
};

// Looks for gate tasks until the seed's replay of the first ones ended and was read.
const probeRead = (searchId: string) =>
  eventually(async () => {
    await app.get(CollectGateTasks).lookNow();
    await drained(() => ({ score: 3, cost: 0.1 }));
    await judged();
    await app.get(CollectGateTasks).lookNow();
    const row = await searchRow(searchId);

    return (row?.gate?.probe?.everyRepeat ?? null) === null ? null : row;
  }, WITHIN);

describe('a station search asked to fix a pattern', () => {
  it('replays the pattern’s tasks first when they join an existing set, and stops the search once they do not show it, and lets its calibrating seed run on to read the station (DOP-10)', async () => {
    await createSet(tenTasks.slice(0, 7));
    await policyAt(searchedAt(), {
      iterations: 1,
      ceiling: 60,
      requestsPerDay: 10,
    });

    const pattern = [
      await anOriginal(),
      await anOriginal(),
      await anOriginal(),
    ];
    const started = await startedFor(`pattern-${randomUUID()}`, [], pattern);
    const seedEntries = async () =>
      db
        .select()
        .from(schema.replayEntry)
        .where(eq(schema.replayEntry.replayId, started.seedReplay.replayId))
        .orderBy(asc(schema.replayEntry.position));
    const patternRuns = new Set(pattern.map((each) => each.runId));
    const placed = await eventually(async () => {
      const entries = await seedEntries();

      return entries.length > 0 ? entries : null;
    }, WITHIN);

    expect(
      placed
        .filter((each) => each.repeat === 1)
        .slice(0, pattern.length)
        .every((each) => patternRuns.has(each.originalRunId)),
    ).toBe(true);

    await drained(() => ({ score: 3, cost: 0.1 }));
    await eventually(
      async () => (await searchState(started.id)) === 'stopped',
      WITHIN,
    );

    const row = await searchRow(started.id);

    expect(row?.stopReason).toBe('not-replay-provable');
    expect(row?.aim?.reproduction).toMatchObject({ tasks: 3, shown: 0 });

    await eventually(async () => {
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();

      return (await replayRow(started.seedReplay.replayId))?.state ===
        'finished'
        ? true
        : null;
    }, WITHIN);

    expect((await seedEntries()).every((each) => each.runId !== null)).toBe(
      true,
    );
    expect(
      (await seedEntries())
        .filter(
          (each) => patternRuns.has(each.originalRunId) && each.repeat <= 2,
        )
        .every((each) => each.runId !== null),
    ).toBe(true);
  }, 180_000);

  it('asks for another search of a pattern a day after a person stopped its search, since a stop is no verdict (DOP-11)', async () => {
    await createSet(await twentyTasks());

    const name = `pattern-${randomUUID()}`;
    // Three of the set's tasks, so the others give its held-out split.
    const started = await startedFor(name, [], tenTasks.slice(0, 3));

    await owner().post(`${teamPath()}/searches/${started.id}/stop`).expect(204);
    await eventually(
      async () => (await searchState(started.id)) === 'stopped',
      WITHIN,
    );

    expect((await searchRow(started.id))?.stopReason).toBe('requested');
    expect(
      await requests().progress({
        workspaceId: team.workspaceId.value,
        stationId: BUILD,
        name,
      }),
    ).toMatchObject({ state: 'ended', waitsFor: 'retry' });
  }, 180_000);

  it('refuses a pattern search whose tasks have no run it can replay, before spending on a seed (DOP-10)', async () => {
    const elsewhere = [{ taskId: randomUUID(), runId: randomUUID() }];

    const outcome = await requests().request(
      asked(`pattern-${randomUUID()}`, elsewhere),
    );

    expect(outcome.outcome).toBe('refused');
    expect(outcome.outcome === 'refused' ? outcome.reason : '').toMatch(
      /^None of the pattern’s tasks has a run/,
    );
  });

  it('ends as not provable by replay when the seed does not reproduce the pattern on its tasks, sends the pattern on to a canary, and lets its calibrating seed finish', async () => {
    await createSet(await twentyTasks());
    await policyAt(searchedAt(), {
      iterations: 1,
      ceiling: 60,
      requestsPerDay: 10,
    });

    const name = `pattern-${randomUUID()}`;
    const started = await startedFor(name, []);

    expect(started.objective).toBe('pattern');

    await drained(() => ({ score: 3, cost: 0.1 }));
    await eventually(
      async () => (await searchState(started.id)) === 'stopped',
      WITHIN,
    );

    const row = await searchRow(started.id);

    expect(row?.stopReason).toBe('not-replay-provable');
    expect(row?.aim?.reproduction).toMatchObject({ tasks: 10, shown: 0 });
    expect(row?.gate).toMatchObject({ needed: 6, from: null, tasks: [] });
    expect(
      await requests().progress({
        workspaceId: team.workspaceId.value,
        stationId: BUILD,
        name,
      }),
    ).toMatchObject({ state: 'ended', waitsFor: 'canary' });
    await eventually(async () => {
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();

      return (await replayRow(started.seedReplay.replayId))?.state ===
        'finished'
        ? true
        : null;
    }, WITHIN);
  }, 180_000);

  it('ends inconclusive, saying why, when too few new failing tasks come within the wait', async () => {
    const twenty = await twentyTasks();

    await createSet(twenty);

    const patternTasks = twenty.slice(0, 10);
    const name = `pattern-${randomUUID()}`;
    const started = await startedFor(
      name,
      patternTasks.map((each) => each.taskId),
      patternTasks,
    );

    await drained(() => ({ score: 3, cost: 0.1 }));

    const agent = await leasedSearchRun(started.id, 1);
    const block = await liveBlock();

    await proposing(agent, {
      name: 'call-bash',
      hypothesis: 'Telling the agent the tool is Bash stops the failing call.',
      station: { ...block, prompt: 'Build it. The shell tool is Bash.' },
    }).expect(201);
    await endedSearchRun(agent);
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();
      return (await searchState(started.id)) === 'waiting';
    }, WITHIN);

    // The wait began 22 days ago, and only one new task came since.
    const row = await searchRow(started.id);
    const gate = row?.gate;

    if (!gate) {
      throw new Error('The search kept no gate');
    }

    const since = new Date(Date.now() - 22 * 24 * 60 * 60 * 1000);

    await db
      .update(schema.replaySearch)
      .set({ gate: { ...gate, from: since.toISOString() } })
      .where(eq(schema.replaySearch.id, started.id));

    await app.get(CollectGateTasks).lookNow();

    expect(
      await eventually(async () => (await searchOf(started.id)).pick, WITHIN),
    ).toMatchObject({ outcome: 'declined', reason: 'inconclusive' });
    expect(
      await requests().progress({
        workspaceId: team.workspaceId.value,
        stationId: BUILD,
        name,
      }),
    ).toMatchObject({
      state: 'ended',
      waitsFor: 'team',
      reason: expect.stringContaining('waited 21 days for 6 tasks') as unknown,
    });
  }, 300_000);

  // A pattern that came too rarely for new tasks to gate its fix in time: its seed classes it before a canary is chosen (DOP-59).
  const quietlyAsked = async (
    name: string,
    patternTasks: readonly Original[],
  ) => {
    await policyAt(searchedAt(), {
      iterations: 1,
      ceiling: 60,
      requestsPerDay: 20,
    });

    const rare = asked(name, patternTasks);

    expect(
      await requests().request({
        ...rare,
        pattern: rare.pattern && {
          ...rare.pattern,
          recent: { tasks: 7, days: 30 },
        },
      }),
    ).toEqual({ outcome: 'started' });

    const started = await activeSearchAt(searchedAt());

    if (!started) {
      throw new Error('Spotlight started no search for the pattern');
    }

    expect(started.aim).toMatchObject({ proof: 'replay', quiet: true });
    expect(started.gate).toBeNull();
    showing.seedCandidateId = started.seedCandidateId;
    showing.live = new Set();

    return started;
  };

  const proposedOnce = async (searchId: string) => {
    await drained(() => ({ score: 3, cost: 0.1 }));

    const agent = await leasedSearchRun(searchId, 1);
    const block = await liveBlock();

    await proposing(agent, {
      name: 'call-bash',
      hypothesis: 'Telling the agent the tool is Bash stops the failing call.',
      station: { ...block, prompt: 'Build it. The shell tool is Bash.' },
    }).expect(201);
    await endedSearchRun(agent);
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();
      return (await searchState(searchId)) === 'finished';
    }, WITHIN);
  };

  // A station has one config pull request open at a time: a person closes the one a pick opened.
  const pullRequestClosed = async (searchId: string) => {
    await eventually(async () => {
      await app.get(OpenConfigPullRequests).processDue();

      const rows = await db
        .select({
          state: schema.configPullRequest.state,
          searchId: schema.configPullRequest.searchId,
        })
        .from(schema.configPullRequest)
        .where(eq(schema.configPullRequest.stationId, BUILD));

      return (
        rows.some((each) => each.searchId === searchId) &&
        rows.every((each) => each.state !== 'opening')
      );
    }, WITHIN);
    await db
      .update(schema.configPullRequest)
      .set({ state: 'closed', open: false, closedBecause: 'by-person' })
      .where(
        and(
          eq(schema.configPullRequest.stationId, BUILD),
          eq(schema.configPullRequest.open, true),
        ),
      );
  };

  const seedReplaysOf = async (searchId: string, seedCandidateId: string) =>
    db
      .select({ id: schema.replay.id })
      .from(schema.replay)
      .where(
        and(
          eq(schema.replay.searchId, searchId),
          eq(schema.replay.candidateId, seedCandidateId),
        ),
      );

  it('classes a pattern that came too rarely to wait for by its seed first, and proves the fix of one on every task on the held-out tasks, with no canary (DOP-59)', async () => {
    const twenty = await twentyTasks();

    await createSet(twenty);

    const started = await quietlyAsked(
      `rare-${randomUUID()}`,
      twenty.slice(0, 4),
    );
    const heldOut = (await searchRow(started.id))?.split.heldOut ?? [];

    expect(heldOut.length).toBeGreaterThanOrEqual(5);
    expect(
      heldOut.some((entry) =>
        twenty.slice(0, 2).some((each) => each.taskId === entry.taskId),
      ),
    ).toBe(false);

    // The plant is in the station prompt: the live config shows it on every run of every task.
    showing.tasks = new Set(twenty.map((each) => each.taskId));
    await proposedOnce(started.id);

    const row = await searchRow(started.id);

    expect(row?.aim).toMatchObject({ proof: 'replay', quiet: true });
    expect(row?.aim?.reproduction?.shown).toBe(row?.aim?.reproduction?.scored);
    expect(row?.aim?.reproduction?.otherShown).toBe(
      row?.aim?.reproduction?.otherScored,
    );
    expect(row?.gate).toBeNull();
    expect(
      await eventually(async () => (await searchOf(started.id)).pick, WITHIN),
    ).toMatchObject({ outcome: 'picked', name: 'call-bash' });
    expect((await searchRow(started.id))?.pick).not.toHaveProperty('forCanary');
    expect(
      firstOf((await searchRow(started.id))?.pick?.proofs ?? [])?.pattern,
    ).toMatchObject({
      wins: heldOut.length,
      losses: 0,
      passes: true,
      stationWide: true,
    });
    expect(
      await seedReplaysOf(started.id, started.seedCandidateId),
    ).toHaveLength(1);
    await pullRequestClosed(started.id);
  }, 300_000);

  it('goes on as a change for a canary on the same seed when that seed finds a rare pattern hits runs at random (DOP-59)', async () => {
    const twenty = await twentyTasks();

    await createSet(twenty);

    const patternTasks = twenty.slice(0, 4);
    const started = await quietlyAsked(`rare-${randomUUID()}`, patternTasks);

    showing.tasks = new Set();
    await drained(() => ({ score: 3, cost: 0.1 }));
    await eventually(async () => {
      const aim = (await searchRow(started.id))?.aim;

      return aim?.proof === 'canary' ? aim : null;
    }, WITHIN);
    await proposedOnce(started.id);

    const row = await searchRow(started.id);

    expect(row?.stopReason).not.toBe('not-replay-provable');
    expect(row?.aim).toMatchObject({
      proof: 'canary',
      quiet: true,
      reproduction: { shown: 0 },
    });
    expect(
      await seedReplaysOf(started.id, started.seedCandidateId),
    ).toHaveLength(1);
    const seeded = await originalsOf(started.seedReplay.replayId);

    expect(patternTasks.every((each) => seeded.includes(each.runId))).toBe(
      true,
    );
    expect(
      await eventually(async () => (await searchOf(started.id)).pick, WITHIN),
    ).toMatchObject({ outcome: 'picked', name: 'call-bash' });
    await pullRequestClosed(started.id);
  }, 300_000);

  it('briefs the agent on the pattern once the seed reproduces it, waits without a slot for new failing tasks, and picks the candidate the sign test on them proves, showing the gates', async () => {
    const twenty = await twentyTasks();

    await createSet(twenty);

    const patternTasks = twenty.slice(0, 10);
    const name = `pattern-${randomUUID()}`;
    const started = await startedFor(
      name,
      patternTasks.map((each) => each.taskId),
      patternTasks,
    );
    const heldOut = (await searchRow(started.id))?.split.heldOut ?? [];

    expect(heldOut).toHaveLength(6);
    expect(
      heldOut.some((entry) =>
        patternTasks.some((each) => each.taskId === entry.taskId),
      ),
    ).toBe(false);

    await drained(() => ({ score: 3, cost: 0.1 }));

    const agent = await leasedSearchRun(started.id, 1);
    const briefing = briefingOf(
      firstOf(
        await db
          .select({ spec: schema.run.spec })
          .from(schema.run)
          .where(eq(schema.run.id, agent.runId)),
      )?.spec,
    );

    expect(briefing).toContain('## The pattern, and how a run shows it');
    expect(briefing).toContain(
      'The live config’s replays showed the pattern in',
    );

    const block = await liveBlock();
    const fix = bodyOf<{ replayId: string }>(
      await proposing(agent, {
        name: 'call-bash',
        hypothesis:
          'Telling the agent the tool is Bash stops the failing call.',
        station: { ...block, prompt: 'Build it. The shell tool is Bash.' },
      }).expect(201),
    );

    expect(fix.replayId).toBeTruthy();
    await endedSearchRun(agent);
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();
      return (await searchState(started.id)) === 'waiting';
    }, WITHIN);

    const waiting = await searchRow(started.id);

    expect(waiting?.active).toBe(false);
    expect(waiting?.endedAt).toBeNull();
    expect(waiting?.gate?.from).toBeTruthy();
    expect(await activeSearchAt(searchedAt())).toBeUndefined();
    expect(
      await requests().progress({
        workspaceId: team.workspaceId.value,
        stationId: BUILD,
        name,
      }),
    ).toMatchObject({
      state: 'waiting',
      reason: expect.stringContaining(
        'Waiting for 6 more failing runs',
      ) as unknown,
    });

    // Six new tasks the pattern shows on, after the evidence was frozen, and one it does not.
    const fresh: Original[] = [];

    for (let made = 0; made < 7; made += 1) {
      fresh.push(await anOriginal());
    }
    for (const each of fresh.slice(0, 6)) {
      showing.live.add(each.runId);
      showing.tasks.add(each.taskId);
    }

    await app.get(CollectGateTasks).lookNow();

    const gating = await searchRow(started.id);

    expect(gating?.state).toBe('holding-out');
    expect(gating?.gate?.tasks.map((each) => each.taskId).sort()).toEqual(
      fresh
        .slice(0, 6)
        .map((each) => each.taskId)
        .sort(),
    );
    expect(gating?.gate?.seed).toBeTruthy();

    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();
      return (await searchState(started.id)) === 'finished';
    }, WITHIN);

    expect(
      await eventually(async () => (await searchOf(started.id)).pick, WITHIN),
    ).toMatchObject({ outcome: 'picked', name: 'call-bash' });
    expect((await searchRow(started.id))?.aim?.reproduction).toMatchObject({
      tasks: 10,
    });
    expect([
      ...new Set(
        await originalsOf(
          (await searchRow(started.id))?.gate?.seed?.replayId ?? '',
        ),
      ),
    ]).toEqual(
      fresh
        .slice(0, 6)
        .map((each) => each.runId)
        .sort(),
    );

    const proof = firstOf((await searchRow(started.id))?.pick?.proofs ?? []);

    expect(proof?.pattern).toMatchObject({
      wins: 6,
      losses: 0,
      ties: 0,
      pValue: 1 / 64,
      candidates: 1,
      passes: true,
    });

    const shown = bodyOf<{
      stations: {
        sets: {
          candidates: {
            name: string;
            search: { proof: { pattern: { wins: number } } | null } | null;
          }[];
        }[];
      }[];
    }>(await owner().get(`${teamPath()}/replayed-candidates`).expect(200))
      .stations.flatMap((station) => station.sets)
      .flatMap((set) => set.candidates)
      .find((each) => each.name === 'call-bash');

    expect(shown?.search?.proof?.pattern.wins).toBe(6);
  }, 300_000);

  it('keeps a candidate its gate tasks could not decide, waits again for new failing tasks, and picks it on them, on 2 when the live config fails every repeat, also for a search that declined it before, and is stopped with its gate’s replays when its request is withdrawn meanwhile (DOP-13, DOP-24)', async () => {
    await pickedPullRequestClosed();

    const twenty = await twentyTasks();

    await createSet(twenty);

    const patternTasks = twenty.slice(0, 10);
    const name = `pattern-${randomUUID()}`;
    const started = await startedFor(
      name,
      patternTasks.map((each) => each.taskId),
      patternTasks,
    );

    await drained(() => ({ score: 3, cost: 0.1 }));

    const agent = await leasedSearchRun(started.id, 1);
    const block = await liveBlock();

    await proposing(agent, {
      name: 'call-bash',
      hypothesis: 'Telling the agent the tool is Bash stops the failing call.',
      station: { ...block, prompt: 'Build it. The shell tool is Bash.' },
    }).expect(201);
    await endedSearchRun(agent);
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();
      return (await searchState(started.id)) === 'waiting';
    }, WITHIN);

    // Six new failing tasks, but the live config's replays show the pattern on only three: three wins and three ties cannot pass.
    const newTasks = async (count: number, seedShows: number) => {
      const made: Original[] = [];

      for (let at = 0; at < count; at += 1) {
        const each = await anOriginal();

        made.push(each);
        showing.live.add(each.runId);
        if (at < seedShows) {
          showing.tasks.add(each.taskId);
        }
      }

      return made;
    };
    // The first two come alone: the live config's replays of them show the pattern on only one, so the gate keeps waiting for six.
    await newTasks(2, 1);
    const probed = await probeRead(started.id);

    expect(probed.gate?.probe).toMatchObject({ everyRepeat: false });
    expect(probed.gate?.probe?.tasks).toHaveLength(2);
    expect(
      await requests().progress({
        workspaceId: team.workspaceId.value,
        stationId: BUILD,
        name,
      }),
    ).toMatchObject({
      state: 'waiting',
      reason: expect.stringContaining(
        'Waiting for 4 more failing runs',
      ) as unknown,
    });

    await newTasks(4, 2);
    await app.get(CollectGateTasks).lookNow();

    const reopened = await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();
      const row = await searchRow(started.id);

      return (row?.gate?.keep?.length ?? 0) > 0 ? row : null;
    }, WITHIN);

    expect(reopened.state).toBe('finished');
    expect(reopened.pick).toBeNull();
    expect(
      await requests().progress({
        workspaceId: team.workspaceId.value,
        stationId: BUILD,
        name,
      }),
    ).toMatchObject({
      state: 'waiting',
      reason: expect.stringContaining(
        'Waiting for 6 more failing runs',
      ) as unknown,
    });

    // Two new tasks the live config fails on every repeat: the gate replays the candidate on them alone, against that probe.
    await newTasks(2, 2);
    await eventually(async () => {
      await app.get(CollectGateTasks).lookNow();
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();
      return (await searchOf(started.id)).pick ?? null;
    }, WITHIN);

    expect((await searchOf(started.id)).pick).toMatchObject({
      outcome: 'picked',
      name: 'call-bash',
    });

    const gated = await searchRow(started.id);

    expect(gated?.gate?.probe?.everyRepeat).toBe(true);
    expect(gated?.gate?.seed?.replayId).toBe(
      gated?.gate?.probe?.replay.replayId,
    );
    expect(gated?.gate?.tasks).toHaveLength(2);
    expect(firstOf(gated?.pick?.proofs ?? [])?.pattern).toMatchObject({
      wins: 2,
      losses: 0,
      ties: 0,
      pValue: 1 / 256 + 1 / 32,
      passes: true,
      bar: { kind: 'every-repeat', tasks: 2, instead: 6, repeats: 2 },
    });

    // A search that declined its candidate as not proven before this rule: its pick is taken back and its gate reopened.
    // As search a81d7bb9: one win and one tie on its held-out pattern tasks.
    const picked = (await searchRow(started.id))?.pick;

    await db
      .update(schema.replaySearch)
      .set({
        gate: null,
        pick: {
          outcome: 'declined',
          reason: 'pattern-not-proven',
          proofs: (picked?.proofs ?? []).map((each) => ({
            ...each,
            pattern: each.pattern && {
              ...each.pattern,
              wins: 1,
              losses: 0,
              ties: 1,
              pValue: 0.5,
              passes: false,
            },
          })),
        },
      })
      .where(eq(schema.replaySearch.id, started.id));
    await app.get(PickSearchCandidates).reconsiderNow();

    expect(await searchRow(started.id)).toMatchObject({
      state: 'finished',
      pick: null,
      gate: { keep: [expect.any(String) as unknown] },
    });

    // Its gate replays two new tasks when the request is withdrawn: it stays finished, and what it replays is cancelled as the event is delivered, with no look of the sweeper.
    await newTasks(2, 2);

    const again = await eventually(async () => {
      await app.get(CollectGateTasks).lookNow();
      const probe = (await searchRow(started.id))?.gate?.probe;

      return probe && (await replayRow(probe.replay.replayId)) ? probe : null;
    }, WITHIN);
    const replayId = again.replay.replayId;

    expect((await replayRow(replayId))?.state).not.toBe('stopped');

    await requests().withdraw({
      workspaceId: team.workspaceId.value,
      stationId: BUILD,
      names: [name],
    });
    await eventually(
      async () => (await replayRow(replayId))?.state === 'stopped',
      WITHIN,
    );

    expect(await searchRow(started.id)).toMatchObject({
      state: 'finished',
      stopReason: 'iterations-spent',
      pick: { outcome: 'declined', reason: 'inconclusive' },
      gate: { closed: true, stoppedFor: 'requested' },
    });
    expect(
      await requests().progress({
        workspaceId: team.workspaceId.value,
        stationId: BUILD,
        name,
      }),
    ).toMatchObject({
      state: 'ended',
      waitsFor: 'retry',
      reason: expect.stringContaining(
        'Someone stopped the search before it ended.',
      ) as unknown,
    });
  }, 400_000);

  it('proposes one change for a pattern no replay can show, calibrating the station in its seed and replaying its candidate only on the other tasks, and starts its canary once the pull request opens (R10-33)', async () => {
    const name = `unused-${randomUUID()}`;
    // The line leaves its canary month out, so Spotlight sizes it up to the 400 USD search month: another canary-aimed search holding 200 USD leaves room, where 4 × the 60 USD search ceiling, 240 USD, once refused it (R11 F19).
    const started = await pickedForCanary(
      name,
      'merge',
      undefined,
      undefined,
      undefined,
      { ceiling: 400, canaryHeld: 200 },
    );

    const canary = await eventually(async () => {
      await app.get(OpenConfigPullRequests).processDue();

      return (
        firstOf(
          await db
            .select()
            .from(canaryTable)
            .where(eq(canaryTable.searchId, started.id)),
        ) ?? null
      );
    }, WITHIN);

    expect(canary.approval).toEqual({ by: 'spotlight' });
    // Never reviewed, so a person merges it, whatever the line says.
    expect(canary.onPass).toBe('suggest');
    expect(
      await requests().progress({
        workspaceId: team.workspaceId.value,
        stationId: BUILD,
        name,
      }),
    ).toMatchObject({ state: 'proposed' });
  }, 300_000);

  it('still proposes the change for a canary when its control loss is under the margin but too spread out for the tasks compared to bound (R10-26)', async () => {
    // The line writes a limit that allows the candidate's 3 regressions, more than the station's replay noise would, so only its control decides the pick.
    const [{ replayCheck: before } = { replayCheck: null }] = await db
      .select({ replayCheck: schema.line.replayCheck })
      .from(schema.line)
      .where(eq(schema.line.id, DELIVERY));

    await db
      .update(schema.line)
      .set({
        replayCheck: {
          maxRegressions: 3,
          ceiling: 10,
          currency: 'USD',
          minGain: 0.05,
        },
      })
      .where(eq(schema.line.id, DELIVERY));

    try {
      const name = `unused-${randomUUID()}`;
      // The candidate fails 3 of the seed's 16 tasks: two searched and one of the 5 held out, so the search's random id never decides the case. The control reads only the held-out tasks: a loss of 1/5, under the margin, that 5 tasks cannot bound under it.
      const failing = (
        seedOriginals: ReadonlySet<string>,
        heldOut: ReadonlySet<string>,
      ) => {
        const sorted = [...seedOriginals].sort();

        return new Set([
          ...sorted.filter((each) => !heldOut.has(each)).slice(0, 2),
          ...sorted.filter((each) => heldOut.has(each)).slice(0, 1),
        ]);
      };
      const started = await pickedForCanary(
        name,
        'suggest',
        'drop-release-notes',
        undefined,
        {
          seed: 5,
          candidate: (original, seedOriginals, heldOut) =>
            failing(seedOriginals, heldOut).has(original) ? 1 : 5,
        },
      );
      const control = firstOf(
        (await searchRow(started.id))?.pick?.proofs ?? [],
      )?.control;

      expect(control).toMatchObject({ verdict: 'underpowered', tasks: 5 });
      expect(control?.loss).toBeCloseTo(1 / 5, 6);
      expect(control?.loss).toBeLessThan(0.25);
      expect(control?.bound).toBeGreaterThan(0.25);
      // The pick opens its config pull request, as for any unproven change.
      expect(
        await eventually(async () => {
          await app.get(OpenConfigPullRequests).processDue();

          return (
            firstOf(
              await db
                .select({ state: schema.configPullRequest.state })
                .from(schema.configPullRequest)
                .where(
                  and(
                    eq(schema.configPullRequest.searchId, started.id),
                    eq(schema.configPullRequest.state, 'opened'),
                  ),
                ),
            ) ?? null
          );
        }, WITHIN),
      ).toEqual({ state: 'opened' });
    } finally {
      await db
        .update(schema.line)
        .set({ replayCheck: before })
        .where(eq(schema.line.id, DELIVERY));
    }
  }, 300_000);

  it('does not decline a candidate for one regression the station’s replay noise allows on a line that writes no limit (R11-F16)', async () => {
    const [{ replayCheck: before } = { replayCheck: null }] = await db
      .select({ replayCheck: schema.line.replayCheck })
      .from(schema.line)
      .where(eq(schema.line.id, DELIVERY));

    await db
      .update(schema.line)
      .set({ replayCheck: null })
      .where(eq(schema.line.id, DELIVERY));

    try {
      // The candidate fails 1 searched task of the seed's 16, which an A/A comparison can flag by chance.
      const failing = (
        seedOriginals: ReadonlySet<string>,
        heldOut: ReadonlySet<string>,
      ) =>
        new Set(
          [...seedOriginals]
            .sort()
            .filter((each) => !heldOut.has(each))
            .slice(0, 1),
        );
      const started = await pickedForCanary(
        `unused-${randomUUID()}`,
        'suggest',
        'drop-release-notes',
        undefined,
        {
          seed: 5,
          candidate: (original, seedOriginals, heldOut) =>
            failing(seedOriginals, heldOut).has(original) ? 1 : 5,
        },
      );
      const proof = firstOf((await searchRow(started.id))?.pick?.proofs ?? []);

      // The suite's earlier replays measured the station's noise, which allows the one regression.
      expect(proof?.regressionLimit).toMatchObject({ kind: 'noise' });
      expect(proof?.regressionLimit?.max).toBeGreaterThanOrEqual(1);
    } finally {
      await db
        .update(schema.line)
        .set({ replayCheck: before })
        .where(eq(schema.line.id, DELIVERY));
    }
  }, 300_000);

  it('recommends merging an unused skill’s removal when no canary can decide at the station’s volume, merges it as the line’s onPass says, and keeps helped at medium for the pattern once merged (DOP-16, DOP-17)', async () => {
    baseline.current = QUIET;

    try {
      const name = `unused-${randomUUID()}`;
      // The candidate removes the unused skill and nothing else.
      const started = await pickedForCanary(
        name,
        'merge',
        'drop-small-pull-requests',
        [
          {
            part: 'skill',
            name: 'small-pull-requests',
            kind: 'removed',
            was: null,
            now: null,
          },
        ],
      );

      const opened = await eventually(async () => {
        await app.get(OpenConfigPullRequests).processDue();

        return (
          firstOf(
            await db
              .select()
              .from(schema.configPullRequest)
              .where(
                and(
                  eq(schema.configPullRequest.searchId, started.id),
                  eq(schema.configPullRequest.state, 'opened'),
                ),
              ),
          ) ?? null
        );
      }, WITHIN);

      expect(opened.canaryRoute).toMatchObject({
        kind: 'unused-removal',
        onPass: 'merge',
      });

      const body =
        github.opened.find((each) => each.branch === opened.branch)?.body ?? '';

      expect(body).toContain(
        'Spotlight recommends merging it: it removes an unused skill, `small-pull-requests`',
      );
      expect(body).toContain('No canary runs: at this station');
      expect(body).toContain('Spotlight merges it once it opens');
      expect(body).toContain('- `skill` · small-pull-requests: removed');
      expect(body).not.toContain('not set → not set');
      expect(body).not.toContain('runs it as a canary');

      await eventually(
        async () =>
          github.merged.some(
            (each) =>
              each.number === opened.number && each.head === opened.lastCommit,
          ),
        WITHIN,
      );
      expect(
        await db
          .select()
          .from(canaryTable)
          .where(eq(canaryTable.searchId, started.id)),
      ).toEqual([]);

      await db
        .update(schema.configPullRequest)
        .set({ checkedAt: new Date(Date.now() - 7 * 60 * 60_000) })
        .where(eq(schema.configPullRequest.id, opened.id));
      await eventually(async () => {
        await app.get(ReconcileConfigPullRequests).processDue();

        return (
          firstOf(
            await db
              .select({ state: schema.configPullRequest.state })
              .from(schema.configPullRequest)
              .where(eq(schema.configPullRequest.id, opened.id)),
          )?.state === 'merged'
        );
      }, WITHIN);

      expect(
        await requests().progress({
          workspaceId: team.workspaceId.value,
          stationId: BUILD,
          name,
        }),
      ).toMatchObject({
        state: 'proposed',
        pullRequest: {
          state: 'merged',
          canary: {
            verdict: 'helped',
            confidence: 'medium',
            from: 'unused-removal',
          },
        },
      });
      expect(
        (
          await app
            .get<SearchOutcomesPort>(SEARCH_OUTCOMES)
            .ofSearch(started.id)
        )?.pullRequest,
      ).toMatchObject({ state: 'merged', canaryRoute: 'unused-removal' });
    } finally {
      baseline.current = BUSY;
    }
  }, 300_000);

  it('says no canary runs and leaves any other change to a person when none can decide at the station’s volume (DOP-16)', async () => {
    baseline.current = QUIET;

    try {
      const started = await pickedForCanary(
        `unused-${randomUUID()}`,
        'merge',
        'trim-the-prompt',
      );
      const opened = await eventually(async () => {
        await app.get(OpenConfigPullRequests).processDue();

        return (
          firstOf(
            await db
              .select()
              .from(schema.configPullRequest)
              .where(
                and(
                  eq(schema.configPullRequest.searchId, started.id),
                  eq(schema.configPullRequest.state, 'opened'),
                ),
              ),
          ) ?? null
        );
      }, WITHIN);
      const body =
        github.opened.find((each) => each.branch === opened.branch)?.body ?? '';

      expect(opened.canaryRoute).toMatchObject({
        kind: 'person',
        because: 'undecidable',
      });
      expect(body).toContain('Spotlight proposes it for a person to judge.');
      expect(body).toContain('No canary runs: at this station');
      expect(body).not.toContain('runs it as a canary');
      expect(body).not.toContain('Spotlight recommends merging');
      expect(
        await db
          .select()
          .from(canaryTable)
          .where(eq(canaryTable.searchId, started.id)),
      ).toEqual([]);
      expect(github.merged.some((each) => each.number === opened.number)).toBe(
        false,
      );
    } finally {
      baseline.current = BUSY;
    }
  }, 300_000);
});
