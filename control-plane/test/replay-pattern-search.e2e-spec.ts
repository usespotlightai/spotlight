import { randomUUID } from 'node:crypto';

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
import { firstOf } from '@shared-kernel/domain/item-at';
import { asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { activeSearchAt, policyAt } from './support/auto-searches';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import {
  anOriginal,
  app,
  BUILD,
  createSet,
  DELIVERY,
  db,
  drained,
  endedSearchRun,
  judged,
  leasedSearchRun,
  liveBlock,
  type Original,
  openSearchFlow,
  owner,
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

openSearchFlow((module) =>
  module.overrideProvider(PATTERN_SIGNALS).useValue(signals),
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
      code: '{"mode":"failing-tool-call","failure":"f"}',
      shows: 'The run calls bash, and the call fails with: No such tool',
      gate: 'yes',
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
});
