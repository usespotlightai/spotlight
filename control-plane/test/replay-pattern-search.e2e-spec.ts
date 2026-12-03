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
import { OpenConfigPullRequests } from '@replays/application/services/open-config-pull-requests.service';
import type { StationBaseline } from '@replays/domain/services/canary-horizon';
import { canary as canaryTable } from '@replays/infrastructure/persistence/drizzle/schemas/canary.schema';
import { firstOf } from '@shared-kernel/domain/item-at';
import { and, asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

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
  DELIVERY,
  db,
  drained,
  endedSearchRun,
  github,
  judged,
  leasedSearchRun,
  liveBlock,
  type Original,
  openSearchFlow,
  owner,
  PROMPT_FILE,
  proposing,
  searchedAt,
  searchOf,
  searchRow,
  searchState,
  team,
  teamPath,
  tenTasks,
  WITHIN,
} from './support/search-flow';

// Which replay runs show the pattern: the seed's runs of these tasks, and nothing else.
const showing = { seedReplayId: '', tasks: new Set<string>() };

const signals: PatternSignalsPort = {
  scored: async (request) => {
    const scored = new Map<string, RunSignal>();

    for (const each of request.runs) {
      const entry = firstOf(
        await db
          .select({ replayId: schema.replayEntry.replayId })
          .from(schema.replayEntry)
          .where(eq(schema.replayEntry.runId, each.runId)),
      );

      scored.set(
        each.runId,
        entry?.replayId === showing.seedReplayId &&
          showing.tasks.has(each.taskId)
          ? 'shown'
          : 'clear',
      );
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

openSearchFlow((module) =>
  module
    .overrideProvider(PATTERN_SIGNALS)
    .useValue(signals)
    .overrideProvider(CanaryBaselines)
    .useValue({ of: async () => BUSY }),
);

const briefingOf = (spec: unknown): string =>
  typeof spec === 'object' &&
  spec !== null &&
  'briefing' in spec &&
  typeof spec.briefing === 'string'
    ? spec.briefing
    : '';

const requests = (): StationSearchRequestsPort =>
  app.get<StationSearchRequestsPort>(STATION_SEARCH_REQUESTS);

// Every task, so both the searched and the held-out split hold some.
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

  showing.seedReplayId = started.seedReplay.replayId;
  showing.tasks = new Set(tasks);

  return started;
};

describe('a station search asked to fix a pattern', () => {
  it('replays the pattern’s tasks first when they join an existing set, and stops before the rest of its seed once they do not show it (DOP-10)', async () => {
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
    const ran = (await seedEntries()).filter((each) => each.runId !== null);

    expect(row?.stopReason).toBe('not-replay-provable');
    expect(row?.aim?.reproduction).toMatchObject({ tasks: 3, shown: 0 });
    expect(ran.length).toBeLessThan(placed.length);
    expect(
      (await seedEntries())
        .filter(
          (each) => patternRuns.has(each.originalRunId) && each.repeat <= 2,
        )
        .every((each) => each.runId !== null),
    ).toBe(true);
  }, 180_000);

  it('asks for another search of a pattern a day after a person stopped its search, since a stop is no verdict (DOP-11)', async () => {
    const name = `pattern-${randomUUID()}`;
    const started = await startedFor(name, []);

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

  it('ends as not provable by replay when the seed does not reproduce the pattern on its tasks, and sends the pattern on to a canary', async () => {
    await createSet(tenTasks);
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
    expect(
      await requests().progress({
        workspaceId: team.workspaceId.value,
        stationId: BUILD,
        name,
      }),
    ).toMatchObject({ state: 'ended', waitsFor: 'canary' });
  }, 180_000);

  it('briefs the agent on the pattern once the seed reproduces it, and picks the candidate the held-out sign test proves, showing the gates', async () => {
    // Twenty tasks hold out six, the fewest a sign test can pass on beside a second candidate.
    const twenty = [...tenTasks];

    while (twenty.length < 20) {
      twenty.push(await anOriginal());
    }
    await createSet(twenty);

    const tasks = twenty.map((each) => each.taskId);
    const started = await startedFor(`pattern-${randomUUID()}`, tasks, twenty);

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
    await drained(() => ({ score: 3, cost: 0.1 }));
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
      tasks: 20,
    });

    const proof = firstOf((await searchRow(started.id))?.pick?.proofs ?? []);

    expect(proof?.pattern).toMatchObject({
      wins: 6,
      losses: 0,
      ties: 0,
      pValue: 1 / 64,
      candidates: 1,
      passes: true,
    });
    // Every task is the pattern's, so none is left to bound a loss on; the e2e calibration only warns.
    expect(proof?.control).toMatchObject({ tasks: 0, verdict: 'underpowered' });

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

  it('proposes one change for a pattern no replay can show, replaying only the other tasks, and starts its canary once the pull request opens', async () => {
    // The pick before opens its pull request; a person closes it, since a station has one open at a time.
    await eventually(async () => {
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
            onPass: 'merge',
          },
        },
      })
      .where(eq(schema.line.id, DELIVERY));

    const twenty = [...tenTasks];

    while (twenty.length < 20) {
      twenty.push(await anOriginal());
    }
    await createSet(twenty);
    github.files.set(CONFIG_FILE, CONFIG_LINE);
    github.files.set(PROMPT_FILE, 'Build it.');

    const patternTasks = twenty.slice(0, 4);
    const name = `unused-${randomUUID()}`;
    // The day's requests are spent: proposing for a canary takes none of them (DOP-12).
    const spent = Array.from({ length: 20 }, () => randomUUID());

    await db
      .update(schema.stationSearchSchedule)
      .set({
        requestDay: new Date().toISOString().slice(0, 10),
        requests: spent,
      })
      .where(eq(schema.stationSearchSchedule.stationId, BUILD));

    const requested = await requests().request(asked(name, patternTasks, true));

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

    expect(seedOriginals.size).toBe(16);
    expect(patternTasks.some((each) => seedOriginals.has(each.runId))).toBe(
      false,
    );

    await drained(() => ({ score: 3, cost: 0.1 }));

    const agent = await leasedSearchRun(started.id, 1);
    const block = await liveBlock();

    bodyOf<{ replayId: string }>(
      await proposing(agent, {
        name: 'drop-release-notes',
        hypothesis:
          'The skill is never loaded, so removing it trims the prompt.',
        station: { ...block, prompt: 'Build it, and keep the prompt short.' },
      }).expect(201),
    );
    await endedSearchRun(agent);
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();
      return (await searchState(started.id)) === 'finished';
    }, WITHIN);

    expect(
      await eventually(async () => (await searchOf(started.id)).pick, WITHIN),
    ).toMatchObject({ outcome: 'picked', name: 'drop-release-notes' });
    expect((await searchRow(started.id))?.aim).toMatchObject({
      proof: 'canary',
      reproduction: null,
    });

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
});
