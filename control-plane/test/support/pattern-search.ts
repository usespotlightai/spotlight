import { randomUUID } from 'node:crypto';

import { CanaryPolicy } from '@lines/domain/value-objects/canary-policy.vo';
import {
  PATTERN_SIGNALS,
  type PatternSignalsPort,
  type RunSignal,
} from '@replays/application/ports/pattern-signals.port';
import {
  STATION_SEARCH_REQUESTS,
  type StationSearchRequest,
  type StationSearchRequestsPort,
} from '@replays/application/ports/station-search-requests.port';
import { AdvanceSearches } from '@replays/application/services/advance-searches.service';
import { CanaryBaselines } from '@replays/application/services/canary-baselines.service';
import { CollectGateTasks } from '@replays/application/services/collect-gate-tasks.service';
import { OpenConfigPullRequests } from '@replays/application/services/open-config-pull-requests.service';
import type { StationBaseline } from '@replays/domain/services/canary-horizon';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { StoredStationChange } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import { firstOf } from '@shared-kernel/domain/item-at';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, expect, vi } from 'vitest';

import { activeSearchAt } from './auto-searches';
import { bodyOf } from './body';
import { allDelivered } from './event-deliveries';
import { eventually } from './eventually';
import * as schema from './schema';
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
  PROMPT_FILE,
  proposing,
  searchedAt,
  searchOf,
  searchRow,
  searchState,
  team,
  tenTasks,
  type Original,
  WITHIN,
} from './search-flow';

type SearchRow = typeof schema.replaySearch.$inferSelect;

// Which runs show the pattern: the live config's replays of these tasks, these live runs, and nothing else.
export const showing = {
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
export const BUSY: StationBaseline = {
  runsPerDay: 400,
  runs: 5_600,
  sentBackOrHeld: { count: 280, of: 5_600 },
  checkFailed: { count: 280, of: 5_600 },
  pattern: null,
};

// A station as quiet as tidepool's, where no canary decides in its window (DOP-16).
export const QUIET: StationBaseline = {
  runsPerDay: 25,
  runs: 350,
  sentBackOrHeld: { count: 18, of: 350 },
  checkFailed: { count: 10, of: 350 },
  pattern: null,
};

export const baseline = { current: BUSY };

export const openPatternSearchFlow = (): void => {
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
};

export const briefingOf = (spec: unknown): string =>
  typeof spec === 'object' &&
  spec !== null &&
  'briefing' in spec &&
  typeof spec.briefing === 'string'
    ? spec.briefing
    : '';

export const requests = (): StationSearchRequestsPort =>
  app.get<StationSearchRequestsPort>(STATION_SEARCH_REQUESTS);

// Twenty tasks, the first ten the pattern's: the split holds out none of the pattern's, so the others give it its held-out tasks.
export const twentyTasks = async (): Promise<Original[]> => {
  const twenty = [...tenTasks];

  while (twenty.length < 20) {
    twenty.push(await anOriginal());
  }

  return twenty;
};

export const asked = (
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

export const startedFor = async (
  name: string,
  tasks: readonly string[],
  patternTasks: readonly Original[] = tenTasks,
): Promise<SearchRow> => {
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
export const pickedPullRequestClosed = async (): Promise<void> => {
  await eventually(async () => {
    if (!(await allDelivered(db, [OPENS_PICKED]))) {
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
export const pickedForCanary = async (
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
): Promise<SearchRow> => {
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
export const probeRead = (searchId: string): Promise<SearchRow> =>
  eventually(async () => {
    await app.get(CollectGateTasks).lookNow();
    await drained(() => ({ score: 3, cost: 0.1 }));
    await judged();
    await app.get(CollectGateTasks).lookNow();
    const row = await searchRow(searchId);

    return (row?.gate?.probe?.everyRepeat ?? null) === null ? null : row;
  }, WITHIN);
