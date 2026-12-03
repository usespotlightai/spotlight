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
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { activeSearchAt, policyAt } from './support/auto-searches';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import {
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
  openSearchFlow,
  proposing,
  searchedAt,
  searchOf,
  searchRow,
  searchState,
  team,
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

const asked = (name: string): StationSearchRequest => {
  // Every task, so both the searched and the held-out split hold some.
  const patternTasks = tenTasks;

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

const startedFor = async (name: string, tasks: readonly string[]) => {
  expect(await requests().request(asked(name))).toEqual({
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
  it('ends as not provable by replay when the seed does not reproduce the pattern on its tasks, and sends the pattern on to a canary', async () => {
    await createSet(tenTasks);
    await policyAt(searchedAt(), { iterations: 1, ceiling: 60 });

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

  it('briefs the agent on the pattern once the seed reproduces it, and picks the candidate whose replays show it on fewer of its tasks', async () => {
    const tasks = tenTasks.map((each) => each.taskId);
    const started = await startedFor(`pattern-${randomUUID()}`, tasks);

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
      tasks: 10,
    });
  }, 300_000);
});
