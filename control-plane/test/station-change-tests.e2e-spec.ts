import { randomUUID } from 'node:crypto';

import { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import { SearchRefusedError } from '@maintenance/domain/exceptions/search-refused.error';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { fieldOf } from '@platform/json/field-of';
import { AdvanceSearches } from '@replays/application/services/advance-searches.service';
import { DispatchReplayRuns } from '@replays/application/services/dispatch-replay-runs.service';
import { OpenConfigPullRequests } from '@replays/application/services/open-config-pull-requests.service';
import { StationConfigs } from '@replays/application/services/station-configs.service';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { DrizzleSearchRepository } from '@replays/infrastructure/persistence/drizzle/repositories/search.repository';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { BuiltInTools } from '@work/application/services/built-in-tools.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { TargetStation } from '@work/domain/value-objects/target-station.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { DrizzleChatRepository } from '@work/infrastructure/persistence/drizzle/repositories/chat.repository';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import { dueNow, policyAt, scheduleOf } from './support/auto-searches';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { writtenStation } from './support/replays';
import * as schema from './support/schema';
import {
  anOriginal,
  app,
  BUILD,
  claimed,
  CONFIG_FILE,
  CONFIG_LINE,
  createSet,
  DELIVERY,
  db,
  drained,
  endedSearchRun,
  finished,
  github,
  judged,
  leasedSearchRun,
  liveBlock,
  openSearchFlow,
  owner,
  POLISH,
  PROMPT_FILE,
  replayEnded,
  replaysSettled,
  searchedAt,
  searchOf,
  searchRow,
  searchRunsOf,
  searchState,
  startSearch,
  stationPath,
  team,
  turnedOff,
  WITHIN,
} from './support/search-flow';

openSearchFlow();

const STATIONS: Readonly<Record<string, { key: string; name: string }>> = {
  [BUILD]: { key: 'build', name: 'Build' },
  [POLISH]: { key: 'polish', name: 'Polish' },
};

interface ImprovingChat {
  readonly chatId: ChatId;
  // It read what the person asked.
  readonly runId: RunId;
}

const improving = async (stationId: string | null): Promise<ImprovingChat> => {
  const station = nonEmpty(stationId) ? STATIONS[stationId] : undefined;
  const runId = RunId.of(randomUUID());
  const chat = Chat.start({
    agent: AgentId.of('agent_juno'),
    lines: [],
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    startedBy: team.owner,
    harness: HarnessId.of('claude-code'),
    body: ChatMessageBody.fromInput('Improve this station.'),
    targetStation:
      nonEmpty(stationId) && station
        ? TargetStation.rehydrate({
            teamId: team.teamId,
            lineId: LineId.of(DELIVERY),
            lineKey: LineKey.of('delivery'),
            lineName: LineName.of('Delivery'),
            stationId: StationId.of(stationId),
            stationKey: StationKey.of(station.key),
            stationName: StationName.of(station.name),
          })
        : null,
    now: new Date(),
    newId: () => randomUUID(),
  }).assignRun(
    runId,
    new Date(),
    ChatSetup.of({
      harness: HarnessId.of('claude-code'),
      model: null,
      effort: null,
      repositories: [],
    }),
  );

  // Its agent does not exist, so the chat would go once the app heard of it.
  chat.pullEvents();
  await app.get(DrizzleChatRepository).add(chat);

  return { chatId: chat.id, runId };
};

interface Answer {
  readonly started: boolean;
  readonly mode?: string;
  readonly refusal?: string;
  readonly reason?: string;
  readonly problems?: readonly string[];
  readonly next: string;
}

const isAnswer = (value: unknown): value is Answer =>
  typeof fieldOf(value, 'started') === 'boolean';

const TEST_STATION_CHANGE = Tool.of('test-station-change');

const tested = async (
  { chatId, runId }: ImprovingChat,
  inputs: Record<string, string>,
): Promise<Answer> => {
  const tool = app.get(BuiltInTools).resolve(TEST_STATION_CHANGE, {
    kind: 'chat',
    runId,
    workspaceId: team.workspaceId,
    chatId,
    teamId: team.teamId,
    requester: team.owner,
    approver: null,
  });

  if (!tool) {
    throw new Error('a chat has no test-station-change tool');
  }

  const result = await tool.call(ToolInputs.of(inputs));

  if (result.outcome !== 'answered') {
    throw new Error(
      `the test-station-change tool failed: ${result.failure.reason}`,
    );
  }

  if (!isAnswer(result.output)) {
    throw new Error('the test-station-change tool answered in another shape');
  }

  return result.output;
};

const change = async (name: string, prompt = 'Build it, in order.\n') => ({
  name,
  hypothesis: 'Draining in order stops the stall.',
  config: JSON.stringify({ ...(await liveBlock()), prompt }),
});

const polishChange = async (name: string) => {
  const block = await writtenStation(app, DELIVERY, 'polish');

  return {
    name,
    hypothesis: 'Polishing in order stops the stall.',
    config: JSON.stringify({ ...block, prompt: 'Polish it, in order.\n' }),
  };
};

const requestedAt = async (stationId: string) => {
  const rows = await db
    .select()
    .from(schema.replaySearch)
    .where(
      and(
        eq(schema.replaySearch.stationId, stationId),
        eq(schema.replaySearch.trigger, 'request'),
      ),
    );

  const latest = firstOf(
    rows.sort(
      (one, other) => other.startedAt.getTime() - one.startedAt.getTime(),
    ),
  );

  if (latest === undefined) {
    throw new Error(`expected a requested search at ${stationId}`);
  }

  return latest;
};

// A search a person asked for at Polish, whose seed is the live config.
const personsSearch = async (name: string) => {
  await policyAt(searchedAt(POLISH), { iterations: 2, ceiling: 60 });
  await freshRequests(POLISH);
  expect(
    await tested(await improving(POLISH), {
      ...(await polishChange(name)),
      mode: 'search',
    }),
  ).toMatchObject({ started: true });

  return requestedAt(POLISH);
};

const noticesTo = async (searchId: string) =>
  db
    .select()
    .from(schema.notice)
    .where(eq(schema.notice.subject, `replay-search ${searchId} result`));

const proposalReplayOf = async (searchId: string) =>
  eventually(async () => {
    await app.get(AdvanceSearches).processDue();
    const iteration = firstOf(
      await db
        .select()
        .from(schema.replaySearchIteration)
        .where(eq(schema.replaySearchIteration.searchId, searchId)),
    );

    return iteration?.proposals[0]?.replay.replayId ?? null;
  }, WITHIN);

// The runs of the tasks people corrected for the station patterns surfaced so far, which a seed replays making the mistake.
const corrected = new Set<string>();

// A pattern of corrections on two tasks a replay can start from: its search judges the claim made from it.
const surfacedStationPattern = async (
  stationId: typeof POLISH,
): Promise<PatternId> => {
  const id = randomUUID();

  await db.insert(schema.pattern).values({
    id,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    lineId: DELIVERY,
    key: `station-${id}`,
    summary: 'Agents polish out of order',
    type: 'station',
    source: 'corrections',
    state: 'surfaced',
    surfacedAt: new Date(),
  });

  for (let each = 0; each < 2; each += 1) {
    const original = await anOriginal(stationId);

    corrected.add(original.runId);
    await db.insert(schema.patternMember).values({
      patternId: id,
      correctionId: randomUUID(),
      taskId: original.taskId,
      stationId,
      at: new Date(),
    });
  }

  return PatternId.of(id);
};

const freshRequests = async (stationId: string): Promise<void> => {
  await db
    .update(schema.stationSearchSchedule)
    .set({ requestDay: null, requests: [] })
    .where(eq(schema.stationSearchSchedule.stationId, stationId));
};

// The Delivery line files its patterns, and asks station searches for them, by itself; only the pattern a test surfaces next waits.
const searchingByItself = async (on = true): Promise<void> => {
  await db
    .delete(schema.pattern)
    .where(
      and(
        eq(schema.pattern.lineId, DELIVERY),
        eq(schema.pattern.state, 'surfaced'),
      ),
    );
  await db
    .update(schema.line)
    .set({
      maintenance: on
        ? {
            enabled: true,
            station: 'build',
            maxOpen: 2,
            file: 'automatic',
            search: 'automatic',
          }
        : null,
    })
    .where(eq(schema.line.id, DELIVERY));
};

const polishSet = async (count: number) => {
  const originals = [];
  for (let each = 0; each < count; each += 1) {
    originals.push(await anOriginal(POLISH));
  }

  return createSet(originals, POLISH);
};

// Live runs of Build's live config that cost this much each, as the insights read prices them.
const pricedLiveRuns = async (cost: number): Promise<string[]> => {
  const live = await app
    .get(StationConfigs)
    .live(LineId.of(DELIVERY), StationId.of(BUILD));

  if (!live) {
    throw new Error('Build has no live config');
  }

  const runIds = Array.from({ length: 3 }, () => `run_${randomUUID()}`);
  const at = new Date();

  await db.insert(schema.runFact).values(
    runIds.map((runId) => ({
      runId,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      lineId: DELIVERY,
      stationId: BUILD,
      taskId: `task_${randomUUID()}`,
      fingerprint: live.fingerprint.value,
      agentFingerprint: live.agentFingerprint.value,
      harness: 'claude-code',
      repositories: [],
      skills: [],
      endedAt: at,
      beganAt: at,
      endedAs: 'completed' as const,
      ending: 'completed' as const,
      resolution: 'other' as const,
      ran: true,
      ranAConfig: false,
      runNumber: 1,
      asked: false,
      usageRecorded: true,
      harnessCost: cost,
      harnessCurrency: 'USD',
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
    })),
  );

  return runIds;
};

describe('the improve-station chat testing its change', () => {
  it('tests the change against the live config on the searched and held-out tasks, opens a config pull request when it holds up, and tells the team', async () => {
    const tasks = [];
    for (let each = 0; each < 17; each += 1) {
      tasks.push(await anOriginal());
    }
    await createSet(tasks);
    await policyAt(searchedAt(), { iterations: 3, ceiling: 60 });
    github.files.set(CONFIG_FILE, CONFIG_LINE);
    github.files.set(PROMPT_FILE, 'Build it.');
    const priced = await pricedLiveRuns(0.1);

    const answer = await tested(
      await improving(BUILD),
      await change('in-order'),
    );

    expect(answer).toMatchObject({ started: true, mode: 'test' });
    expect(answer.next).toContain('searched tasks');
    expect(answer.next).toContain('inbox');

    const search = await requestedAt(BUILD);

    expect(search).toMatchObject({ trigger: 'request', iterations: 1 });
    expect(search.requests).toEqual([
      expect.objectContaining({
        name: 'in-order',
        requestedBy: team.owner.value,
      }),
    ]);
    expect(
      (await owner().get(`${stationPath()}/running-replays`).expect(200)).body,
    ).toMatchObject({
      search: {
        searchId: search.id,
        trigger: 'request',
        requested: ['in-order'],
        // R7-5: what it set out to replay, before it spends.
        plan: {
          patternTasks: 0,
          otherTasks: 17,
          repeats: 1,
          candidates: 2,
        },
        pattern: null,
      },
      checks: [],
    });
    // R10-24: before its seed measures a run, the plan prices runs as the live config's ran, not by the ceiling's split.
    const { plan } = bodyOf<{
      readonly search: {
        readonly plan: {
          readonly runs: number;
          readonly expected: { readonly amount: number };
        };
      };
    }>(
      await owner().get(`${stationPath()}/running-replays`).expect(200),
    ).search;
    expect(plan.expected.amount).toBeCloseTo(0.1 * plan.runs, 2);
    await db
      .delete(schema.runFact)
      .where(inArray(schema.runFact.runId, priced));
    const schedule = await scheduleOf(searchedAt());

    expect(schedule?.lastStartedAt).toBeNull();
    expect(schedule?.searchedTasks.length).toBeGreaterThan(0);
    expect(schedule?.requests).toHaveLength(1);

    const id = search.id;
    const seed = search.seedReplay.replayId;

    await drained(() => ({ score: 2, cost: 0.1 }));
    expect(await replayEnded(seed)).toBe('finished');

    const proposed = await proposalReplayOf(id);

    expect(await searchRunsOf(id)).toEqual([]);

    await drained(() => ({ score: 5, cost: 0.1 }));
    expect(await replayEnded(proposed)).toBe('finished');
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      return (await searchRow(id))?.heldOut.length === 1;
    }, WITHIN);
    await drained(() => ({ score: 5, cost: 0.1 }));
    await eventually(async () => {
      await judged();
      return (await searchState(id)) === 'finished';
    }, WITHIN);
    await eventually(async () => {
      await app.get(OpenConfigPullRequests).processDue();
      const opened = firstOf(
        await db
          .select()
          .from(schema.configPullRequest)
          .where(eq(schema.configPullRequest.searchId, id)),
      );

      return opened?.state === 'opened';
    }, WITHIN);

    expect((await searchOf(id)).pick).toMatchObject({
      outcome: 'picked',
      name: 'in-order',
    });

    const notices = await eventually(async () => {
      const found = await noticesTo(id);

      return found.length > 0 ? found : null;
    }, WITHIN);

    expect(notices).toEqual([
      expect.objectContaining({
        addresseeId: null,
        headline:
          'Spotlight opened a config pull request for the Build station',
        externalUrl: expect.stringMatching(
          /^https:\/\/github\.com\//,
        ) as unknown,
      }),
    ]);
  }, 600_000);

  it('refuses a new test while a config pull request for the station is open, and says why', async () => {
    expect(
      await tested(await improving(BUILD), await change('second-try')),
    ).toMatchObject({
      started: false,
      refusal: 'pull-request-open',
      reason:
        'A config pull request for the station is open. A person must merge or close it first.',
      next: expect.stringContaining('Terraform diff') as unknown,
    });
  });

  it('tells the person who asked why no pull request opened, with the result of their change', async () => {
    await polishSet(10);
    await policyAt(searchedAt(POLISH), { iterations: 3, ceiling: 60 });

    const answer = await tested(
      await improving(POLISH),
      await polishChange('worse'),
    );

    expect(answer).toMatchObject({ started: true, mode: 'test' });

    const search = await requestedAt(POLISH);
    const id = search.id;

    await drained(() => ({ score: 4, cost: 0.1 }));
    expect(await replayEnded(search.seedReplay.replayId)).toBe('finished');
    await proposalReplayOf(id);
    await drained(() => ({ score: 1, cost: 0.1 }));
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      await judged();
      const row = await searchRow(id);

      return (
        row?.state === 'finished' ||
        (row?.state === 'holding-out' && row.heldOut.length > 0)
      );
    }, WITHIN);
    await drained(() => ({ score: 1, cost: 0.1 }));
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      await judged();
      return (await searchState(id)) === 'finished';
    }, WITHIN);

    const notices = await eventually(async () => {
      const found = await noticesTo(id);

      return found.length > 0 ? found : null;
    }, WITHIN);

    expect(notices).toEqual([
      expect.objectContaining({
        addresseeId: team.owner.value,
        headline:
          'Spotlight did not open a config pull request for the Polish station',
        points: [
          expect.stringMatching(
            /^(No candidate did better than the live config on the (searched|held-out) tasks|Inconclusive: compared on \d tasks? \(needs 5\), so it is not known whether a candidate does better than the live config)\.$/,
          ),
          expect.stringMatching(
            /^Candidate worse: Gate \(b\), success on \d+ control tasks?: /,
          ),
          expect.stringMatching(
            /^Live config: (\d+% success on (\d+ of )?\d+ searched tasks?|none of the \d+ searched tasks? scored)\.$/,
          ),
          expect.stringMatching(
            /^Candidate worse(: inconclusive: compared on \d tasks? \(needs 5\)\. It spent \d+\.\d\d USD, and its share of the ceiling was \d+\.\d\d USD\.|, held-out gain: [+−]\d+ points|(: (\d+% success on (\d+ of )?\d+ searched tasks?|none of the \d+ searched tasks? scored)\. It did not beat the live config there\.| did not beat the live config on the searched tasks\.) Searched gain: [+−]\d+ points)$/,
          ),
        ],
      }),
    ]);
    expect(
      await db
        .select()
        .from(schema.notice)
        .where(
          and(
            eq(schema.notice.subject, `replay-search ${id} result`),
            isNull(schema.notice.addresseeId),
          ),
        ),
    ).toEqual([]);
  }, 300_000);

  it('ignores the cooldown and the period, and starts a search whose first candidate is the change when the person asks for a search', async () => {
    const earlier = await startSearch({ iterations: 1, ceiling: 60 }, POLISH);

    await turnedOff(earlier.id);
    await policyAt(searchedAt(POLISH), { iterations: 3, ceiling: 60 });
    await dueNow(searchedAt(POLISH), { lastStartedAt: new Date() });

    const answer = await tested(await improving(POLISH), {
      ...(await polishChange('searched-start')),
      mode: 'search',
    });

    expect(answer).toMatchObject({ started: true, mode: 'search' });

    const search = await requestedAt(POLISH);
    const id = search.id;

    expect(search.iterations).toBe(3);

    await drained(() => ({ score: 2, cost: 0.1 }));
    expect(await replayEnded(search.seedReplay.replayId)).toBe('finished');

    const proposed = await proposalReplayOf(id);
    const first = firstOf(
      await db
        .select()
        .from(schema.replaySearchIteration)
        .where(eq(schema.replaySearchIteration.searchId, id)),
    );

    expect(first).toMatchObject({ number: 1, kind: 'request', runId: null });
    expect(first?.proposals[0]).toMatchObject({
      name: 'searched-start',
      requestedBy: team.owner.value,
    });

    await drained(() => ({ score: 3, cost: 0.1 }));
    expect(await replayEnded(proposed)).toBe('finished');
    await leasedSearchRun(id, 2);
    await turnedOff(id);
  }, 300_000);

  it('adds the change to a running search that can still take candidates, and refuses once it cannot', async () => {
    const running = await startSearch({ iterations: 2, ceiling: 60 }, POLISH);
    const joined = await tested(
      await improving(POLISH),
      await polishChange('joined'),
    );

    expect(joined).toMatchObject({ started: true, outcome: 'joined' });
    expect(joined.next).toContain('iteration 1 of 2');
    expect((await searchRow(running.id))?.requests).toEqual([
      expect.objectContaining({ name: 'joined' }),
    ]);

    await turnedOff(running.id);

    const last = await startSearch({ iterations: 1, ceiling: 60 }, POLISH);

    await drained(() => ({ score: 2, cost: 0.1 }));
    expect(await replayEnded(last.seedReplayId)).toBe('finished');
    await leasedSearchRun(last.id, 1);

    expect(
      await tested(await improving(POLISH), await polishChange('too-late')),
    ).toMatchObject({
      started: false,
      refusal: 'search-running',
      reason:
        'A search of the station is running and takes no more candidates.',
    });

    await turnedOff(last.id);
  }, 300_000);

  it('keeps a station pattern waiting while a search a person asked for runs at the station, since a pattern search starts afresh on its own tasks', async () => {
    const running = await personsSearch('person-first');
    const waiting = await surfacedStationPattern(POLISH);

    await expect(
      app.get(PatternFiling).file(waiting, team.owner),
    ).rejects.toThrow(SearchRefusedError);
    expect(
      firstOf(
        await db
          .select()
          .from(schema.pattern)
          .where(eq(schema.pattern.id, waiting.value)),
      ),
    ).toMatchObject({ state: 'surfaced', searchClaimedAt: null });
    expect(await searchRow(running.id)).toMatchObject({ asks: [] });

    await turnedOff(running.id);
  }, 300_000);

  it('starts a search for a filed station pattern whose agent is asked to fix it, with no candidate that changes nothing', async () => {
    const earlier = await startSearch({ iterations: 1, ceiling: 60 }, POLISH);

    await turnedOff(earlier.id);
    await eventually(() => replaysSettled(earlier.id), WITHIN);
    await policyAt(searchedAt(POLISH), { iterations: 2, ceiling: 60 });
    await freshRequests(POLISH);

    const pattern = await surfacedStationPattern(POLISH);
    const filed = await app.get(PatternFiling).file(pattern, team.owner);

    expect(filed.route).toEqual({ kind: 'search' });

    const search = await requestedAt(POLISH);

    expect(search).toMatchObject({
      requests: [],
      asks: [
        expect.objectContaining({ name: `pattern-${pattern.value}`, from: 1 }),
      ],
    });
    expect(
      (
        await db
          .select()
          .from(schema.replayCandidate)
          .where(eq(schema.replayCandidate.searchId, search.id))
      ).map((each) => each.name),
    ).not.toContain(`pattern-${pattern.value}`);

    await drained((_replay, _repeat, original) => ({
      score: 2,
      cost: 0.1,
      mistake: corrected.has(original),
    }));
    expect(await replayEnded(search.seedReplay.replayId)).toBe('finished');

    const agent = await leasedSearchRun(search.id, 1);
    const briefing = fieldOf(
      (await searchRunsOf(search.id)).find((each) => each.id === agent.runId)
        ?.spec,
      'briefing',
    );

    expect(
      firstOf(
        await db
          .select()
          .from(schema.replaySearchIteration)
          .where(eq(schema.replaySearchIteration.searchId, search.id)),
      ),
    ).toMatchObject({ number: 1, kind: 'propose', proposals: [] });
    expect(briefing).toContain('## What you were asked to fix');
    expect(briefing).toContain('Agents polish out of order');

    await turnedOff(search.id);
  }, 300_000);

  it('asks a search by itself for a station pattern on a line that files and searches by itself, as Spotlight, and leaves it to the team once that search ends', async () => {
    const earlier = await startSearch({ iterations: 1, ceiling: 60 }, POLISH);

    await turnedOff(earlier.id);
    await eventually(() => replaysSettled(earlier.id), WITHIN);
    await policyAt(searchedAt(POLISH), { iterations: 2, ceiling: 60 });
    await freshRequests(POLISH);
    await searchingByItself();

    try {
      const pattern = await surfacedStationPattern(POLISH);

      await app.get(PatternFiling).fillSlots(LineId.of(DELIVERY));

      const settled = await eventually(async () => {
        const row = firstOf(
          await db
            .select()
            .from(schema.pattern)
            .where(eq(schema.pattern.id, pattern.value)),
        );

        return row?.state === 'fixing' || nonEmpty(row?.searchRefusalReason)
          ? row
          : null;
      }, WITHIN);

      expect(settled).toMatchObject({ state: 'fixing', routeKind: 'search' });

      const search = await requestedAt(POLISH);

      expect(search.asks).toEqual([
        expect.objectContaining({
          name: `pattern-${pattern.value}`,
          requestedBy: null,
          from: 1,
        }),
      ]);

      await turnedOff(search.id);
    } finally {
      await searchingByItself(false);
    }
  }, 300_000);

  it('refuses a pattern’s search while an earlier search’s replay still holds the set, saying so, and asks again by itself once it lets go (DOP-46)', async () => {
    const earlier = await startSearch({ iterations: 1, ceiling: 60 }, POLISH);
    // A replay run on a host keeps the set in use until the host reports it ended.
    const held = await eventually(async () => {
      await app.get(DispatchReplayRuns).processDue();
      return claimed();
    }, WITHIN);

    await turnedOff(earlier.id);
    expect(await replaysSettled(earlier.id)).toBe(false);
    await policyAt(searchedAt(POLISH), { iterations: 2, ceiling: 60 });
    await freshRequests(POLISH);
    await searchingByItself();

    try {
      const pattern = await surfacedStationPattern(POLISH);
      const patternRow = async () =>
        firstOf(
          await db
            .select()
            .from(schema.pattern)
            .where(eq(schema.pattern.id, pattern.value)),
        );
      const inUse = `The replay set of the station is still in use by search ${earlier.id}, so it cannot take in the pattern’s tasks yet.`;

      await expect(
        app.get(PatternFiling).file(pattern, team.owner),
      ).rejects.toThrow(inUse);

      await app.get(PatternFiling).fillSlots(LineId.of(DELIVERY));

      // The end of the earlier search has the station asked again in the background, which lifts the reason for a moment.
      expect(
        await eventually(async () => {
          const row = await patternRow();

          return nonEmpty(row?.searchRefusalReason) ? row : null;
        }, WITHIN),
      ).toMatchObject({
        state: 'surfaced',
        searchRefusalReason: expect.stringContaining(inUse) as unknown,
      });

      await finished(held, 2, 0.1);

      expect(
        await eventually(async () => {
          const row = await patternRow();

          return row?.state === 'fixing' ? row : null;
        }, WITHIN),
      ).toMatchObject({ routeKind: 'search', searchRefusalReason: null });

      const search = await requestedAt(POLISH);

      expect(search.asks).toEqual([
        expect.objectContaining({ name: `pattern-${pattern.value}` }),
      ]);

      await turnedOff(search.id);
    } finally {
      await searchingByItself(false);
    }
  }, 300_000);

  it('leaves a station pattern waiting with why when the station refuses the search it asked for by itself', async () => {
    await searchingByItself();

    try {
      const running = await personsSearch('person-running');

      await drained(() => ({ score: 2, cost: 0.1 }));
      expect(await replayEnded(running.seedReplay.replayId)).toBe('finished');

      const pattern = await surfacedStationPattern(POLISH);

      await app.get(PatternFiling).fillSlots(LineId.of(DELIVERY));

      expect(
        await eventually(async () => {
          const row = firstOf(
            await db
              .select()
              .from(schema.pattern)
              .where(eq(schema.pattern.id, pattern.value)),
          );

          return nonEmpty(row?.searchRefusalReason) ? row : null;
        }, WITHIN),
      ).toMatchObject({
        state: 'surfaced',
        searchClaimedAt: null,
        searchRefusalReason:
          'The station is running another search. A fix for a pattern needs a search of its own: ask for it again once that one ends.',
      });

      // Once the search lets go of the set, a line that searches by itself would ask for the refused pattern's search again.
      await searchingByItself(false);
      await turnedOff(running.id);
    } finally {
      await searchingByItself(false);
    }
  }, 300_000);

  it('gives the station to a pattern’s search from a scheduled search once that one measured its calibration, stopping it as superseded (DOP-34)', async () => {
    await searchingByItself();

    try {
      await policyAt(searchedAt(POLISH), { iterations: 1, ceiling: 60 });
      await freshRequests(POLISH);
      const scheduled = await startSearch(
        { iterations: 1, ceiling: 60 },
        POLISH,
      );

      await drained(() => ({ score: 2, cost: 0.1 }));
      expect(await replayEnded(scheduled.seedReplayId)).toBe('finished');
      await leasedSearchRun(scheduled.id, 1);

      const pattern = await surfacedStationPattern(POLISH);

      await app.get(PatternFiling).fillSlots(LineId.of(DELIVERY));

      expect(await searchRow(scheduled.id)).toMatchObject({
        state: 'stopped',
        stopReason: 'superseded',
      });

      const search = await requestedAt(POLISH);

      expect(search.asks).toEqual([
        expect.objectContaining({ name: `pattern-${pattern.value}` }),
      ]);
      expect(
        firstOf(
          await db
            .select()
            .from(schema.pattern)
            .where(eq(schema.pattern.id, pattern.value)),
        ),
      ).toMatchObject({ state: 'fixing', routeKind: 'search' });

      await turnedOff(search.id);
    } finally {
      await searchingByItself(false);
    }
  }, 300_000);

  it('leaves the scheduled search running, with nothing of the pattern’s search kept, when that one fails to start as the other stops', async () => {
    await policyAt(searchedAt(POLISH), { iterations: 1, ceiling: 60 });
    await freshRequests(POLISH);
    const scheduled = await startSearch({ iterations: 1, ceiling: 60 }, POLISH);

    await drained(() => ({ score: 2, cost: 0.1 }));
    expect(await replayEnded(scheduled.seedReplayId)).toBe('finished');

    const agent = await leasedSearchRun(scheduled.id, 1);
    const runOf = async () => {
      const run = (await searchRunsOf(scheduled.id)).find(
        (each) => each.id === agent.runId,
      );

      return { state: run?.state, turn: run?.turn };
    };
    const running = await runOf();
    const before = await searchRow(scheduled.id);
    const searchesAt = async () =>
      (
        await db
          .select()
          .from(schema.replaySearch)
          .where(eq(schema.replaySearch.stationId, POLISH))
      ).length;
    const known = await searchesAt();
    const pattern = await surfacedStationPattern(POLISH);
    const searches = app.get(DrizzleSearchRepository);
    const stoppedByThen: unknown[] = [];
    const add = vi.spyOn(searches, 'add').mockImplementation(async () => {
      // Read in the same transaction, in which the scheduled search has stopped already.
      const search = await searches.find(SearchId.of(scheduled.id));

      stoppedByThen.push(search?.stopReason);
      throw new Error('the database went away');
    });

    try {
      await expect(
        app.get(PatternFiling).file(pattern, team.owner),
      ).rejects.toThrow('the database went away');
    } finally {
      add.mockRestore();
    }

    expect(stoppedByThen).toEqual(['superseded']);
    expect(await searchRow(scheduled.id)).toEqual(before);
    expect(await searchesAt()).toBe(known);
    expect(await runOf()).toEqual(running);

    await turnedOff(scheduled.id);
  }, 300_000);

  it('replays a change that joined a running search before the ceiling ends that search', async () => {
    await policyAt(searchedAt(POLISH), { iterations: 3, ceiling: 20 });
    await freshRequests(POLISH);

    const running = await startSearch({ iterations: 3, ceiling: 20 }, POLISH);

    await drained(() => ({ score: 2, cost: 0.01 }));
    expect(await replayEnded(running.seedReplayId)).toBe('finished');

    const agent = await leasedSearchRun(running.id, 1);

    expect(
      await tested(
        await improving(POLISH),
        await polishChange('before-ceiling'),
      ),
    ).toMatchObject({
      outcome: 'joined',
      next: expect.stringContaining('iteration 2 of 3') as unknown,
    });

    await endedSearchRun(agent, false, 19);

    const second = await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      const rows = await db
        .select()
        .from(schema.replaySearchIteration)
        .where(eq(schema.replaySearchIteration.searchId, running.id));

      return rows.find((each) => each.number === 2) ?? null;
    }, WITHIN);

    expect(second).toMatchObject({ kind: 'request', runId: null });
    await eventually(
      async () =>
        ((
          await db
            .select()
            .from(schema.replaySearchIteration)
            .where(eq(schema.replaySearchIteration.searchId, running.id))
        ).find((each) => each.number === 2)?.proposals.length ?? 0) === 1,
      WITHIN,
    );
    await turnedOff(running.id);
  }, 300_000);

  it('replays a tested change on the tasks its expensive seed reached before the ceiling stopped it, with what the seed left', async () => {
    await policyAt(searchedAt(POLISH), { iterations: 1, ceiling: 4 });
    await freshRequests(POLISH);

    const answer = await tested(
      await improving(POLISH),
      await polishChange('after-cap'),
    );
    expect(answer).toMatchObject({ started: true, mode: 'test' });

    const search = await requestedAt(POLISH);
    const seed = search.seedReplay.replayId;

    await drained(() => ({ score: 2, cost: 0.6 }));
    expect(await replayEnded(seed)).toBe('ceiling-reached');

    const proposed = await proposalReplayOf(search.id);
    const originalsOf = async (replayId: string) =>
      new Set(
        (
          await db
            .select()
            .from(schema.replayEntry)
            .where(eq(schema.replayEntry.replayId, replayId))
        )
          .filter((each) => replayId !== seed || each.runId !== null)
          .map((each) => each.originalRunId),
      );
    try {
      const reached = await originalsOf(seed);
      const compared = await eventually(async () => {
        const found = await originalsOf(proposed);

        return found.size > 0 ? found : null;
      }, WITHIN);

      expect([...compared].every((each) => reached.has(each))).toBe(true);
    } finally {
      await turnedOff(search.id);
    }
  }, 300_000);

  it('refuses while the last search of the station has not given its result', async () => {
    const last = firstOf(
      await db
        .select()
        .from(schema.replaySearch)
        .where(eq(schema.replaySearch.stationId, POLISH))
        .orderBy(desc(schema.replaySearch.startedAt))
        .limit(1),
    );

    if (last === undefined) {
      throw new Error('expected a search at the station');
    }

    expect(last.endedAt).not.toBeNull();

    await db
      .update(schema.replaySearch)
      .set({ state: 'finished', pick: null })
      .where(eq(schema.replaySearch.id, last.id));

    expect(
      await tested(await improving(POLISH), await polishChange('pending')),
    ).toMatchObject({
      started: false,
      refusal: 'result-pending',
      reason: 'The last search of the station has not given its result yet.',
    });

    await db
      .update(schema.replaySearch)
      .set({ state: last.state, pick: last.pick ?? null })
      .where(eq(schema.replaySearch.id, last.id));
  });

  it('gives the day back the request of a search turned off without a verdict, and refuses a fourth request that learned something on the same day (DOP-12)', async () => {
    await policyAt(searchedAt(POLISH), { iterations: 1, ceiling: 60 });
    await freshRequests(POLISH);

    const countedAt = async () =>
      (await scheduleOf(searchedAt(POLISH)))?.requests.length ?? 0;

    expect(
      await tested(await improving(POLISH), await polishChange('first')),
    ).toMatchObject({ outcome: 'started' });
    expect(await countedAt()).toBe(1);
    await turnedOff((await requestedAt(POLISH)).id);
    await eventually(async () => (await countedAt()) === 0);

    await db
      .update(schema.stationSearchSchedule)
      .set({
        requestDay: new Date().toISOString().slice(0, 10),
        requests: [randomUUID(), randomUUID(), randomUUID()],
      })
      .where(eq(schema.stationSearchSchedule.stationId, POLISH));

    expect(
      await tested(await improving(POLISH), await polishChange('fourth')),
    ).toMatchObject({
      started: false,
      refusal: 'request-limit',
      reason: expect.stringMatching(
        /^The station took the most requested tests for today\. Maximum requests a day: 3\. The count resets at \d{4}-\d{2}-\d{2} 00:00 UTC\. To allow more, set requests_per_day /,
      ) as unknown,
    });
  });

  it('refuses when the search ceiling cannot pay for one replay of each task', async () => {
    await policyAt(searchedAt(POLISH), { iterations: 1, ceiling: 0.05 });
    await freshRequests(POLISH);

    expect(
      await tested(await improving(POLISH), await polishChange('too-cheap')),
    ).toMatchObject({
      started: false,
      refusal: 'ceiling-too-low',
      reason: expect.stringMatching(
        /^The search budget doesn’t cover every task for every candidate/,
      ) as unknown,
    });
  });

  it('refuses when the searches of the line this month leave no room for one more under the monthly ceiling', async () => {
    await policyAt(
      searchedAt(POLISH),
      { iterations: 1, ceiling: 60 },
      { monthlyCeiling: 60 },
    );
    await freshRequests(POLISH);

    // Readiness sizes the month after the station's own gates, so this runs while the station is not noisy. The 60 USD plan fits a whole 60 USD month, so the refusal names the reset, not a raise (R11-P3-31).
    expect(
      await tested(await improving(POLISH), await polishChange('over-month')),
    ).toMatchObject({
      started: false,
      refusal: 'monthly-ceiling',
      reason: expect.stringMatching(
        /^This search needs 60\.00 USD, but the line's searches have \d+\.\d{2} USD of 60\.00 USD monthly_ceiling left until \d{4}-\d{2}-01; raise monthly_ceiling to at least \d+\.\d{2} USD\.$/,
      ) as unknown,
    });
  });

  it('refuses when two replays of the same task disagree clearly more often than A/A allows (DOP-72)', async () => {
    await polishSet(10);
    await policyAt(searchedAt(POLISH), { iterations: 1, ceiling: 60 });
    await freshRequests(POLISH);

    expect(
      await tested(await improving(POLISH), await polishChange('calibrating')),
    ).toMatchObject({ outcome: 'started' });

    const calibrating = await requestedAt(POLISH);
    await drained((_replayId, repeat) => ({
      score: repeat === 1 ? 5 : 1,
      cost: 0.01,
    }));
    expect(await replayEnded(calibrating.seedReplay.replayId)).toBe('finished');
    await turnedOff(calibrating.id);
    await freshRequests(POLISH);

    const noisy = await tested(
      await improving(POLISH),
      await polishChange('noisy'),
    );

    await turnedOff((await requestedAt(POLISH)).id);

    expect(noisy).toMatchObject({
      started: false,
      refusal: 'noisy',
      reason: expect.stringMatching(
        /^Replaying the same tasks with the live configuration gives inconsistent results\. Spotlight can’t reliably compare configurations\. Two replays of the same task disagreed on 100% of 10 tasks; Spotlight allows at most 20%\./,
      ) as unknown,
    });
  }, 300_000);

  it('refuses when search is off for the station', async () => {
    await policyAt(searchedAt(POLISH), { iterations: 1, ceiling: 60 });
    await db
      .update(schema.station)
      .set({
        search: {
          enabled: false,
          ceiling: 60,
          period: null,
          onAlert: null,
          cooldown: null,
          agent: { harness: 'claude-code', model: null, effort: 'high' },
          iterations: 1,
          repeats: null,
          objective: null,
        },
      })
      .where(eq(schema.station.id, POLISH));

    expect(
      await tested(await improving(POLISH), await polishChange('off')),
    ).toMatchObject({
      started: false,
      refusal: 'search-off',
      reason: 'Search is off for the station in the Terraform of the line.',
    });
  });

  it('refuses a replay set with too few tasks', async () => {
    await polishSet(3);
    await policyAt(searchedAt(POLISH), { iterations: 1, ceiling: 60 });

    expect(
      await tested(await improving(POLISH), await polishChange('few')),
    ).toMatchObject({
      started: false,
      refusal: 'set-too-small',
      reason:
        'The station’s replay set has 3 tasks to measure a change on; Spotlight needs at least 5. Merge or accept 2 more tasks at this station. Once the set has 5, searches can start again.',
    });
  });

  it('rejects a change the line does not take, with each problem', async () => {
    const answer = await tested(await improving(POLISH), {
      ...(await polishChange('Not A Slug')),
    });

    expect(answer).toMatchObject({
      started: false,
      refusal: 'invalid-change',
      problems: [expect.stringMatching(/^name: /)],
    });
  });

  it('rejects a tested change that runs as the live config does', async () => {
    const block = await writtenStation(app, DELIVERY, 'polish');

    expect(
      await tested(await improving(POLISH), {
        name: 'as-live',
        hypothesis: 'The live config, proposed as a fix.',
        config: JSON.stringify(block),
      }),
    ).toMatchObject({
      started: false,
      refusal: 'invalid-change',
      problems: [expect.stringMatching(/^station: changes nothing/)],
    });
  });

  it('refuses a chat that improves no station, and another station than its own', async () => {
    expect(
      await tested(await improving(null), await polishChange('nowhere')),
    ).toMatchObject({ started: false, refusal: 'not-improving' });
    expect(
      await tested(await improving(POLISH), {
        ...(await polishChange('elsewhere')),
        station: 'build',
      }),
    ).toMatchObject({ started: false, refusal: 'other-station' });
  });

  it('offers no such tool to a task run', () => {
    expect(
      app.get(BuiltInTools).resolve(TEST_STATION_CHANGE, {
        kind: 'task',
        runId: RunId.of(randomUUID()),
        workspaceId: team.workspaceId,
        taskId: TaskId.of(randomUUID()),
        stationId: StationId.of(POLISH),
        requester: team.owner,
      }),
    ).toBeNull();
  });
});
