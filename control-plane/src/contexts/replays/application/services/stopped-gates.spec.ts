import {
  A_JUDGE_PROFILE,
  judgesReading,
} from '@replays/application/ports/judges.fake-spec';
import type {
  SearchNotice,
  StationNotice,
} from '@replays/application/ports/search-notices.port';
import { ListRunningSearchesHandler } from '@replays/application/queries/handlers/list-running-searches.handler';
import { ListRunningSearchesQuery } from '@replays/application/queries/list-running-searches.query';
import { CancelReplayRuns } from '@replays/application/services/cancel-replay-runs.service';
import { CancelSearch } from '@replays/application/services/cancel-search.service';
import { DeleteSearches } from '@replays/application/services/delete-searches.service';
import { NoticeSearchResults } from '@replays/application/services/notice-search-results.service';
import {
  accessFor,
  CLOCK,
  FakeSuppliers,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  PERSON,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { SearchFindings } from '@replays/application/services/search-findings.service';
import { SetHealths } from '@replays/application/services/set-healths.service';
import type { StationChangeTests } from '@replays/application/services/station-change-tests.service';
import { StationSearchRequests } from '@replays/application/services/station-search-requests.service';
import { StopReplaysOfChangedJudge } from '@replays/application/services/stop-replays-of-changed-judge.service';
import { TurnOffSearches } from '@replays/application/services/turn-off-searches.service';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { SearchGateSettled } from '@replays/domain/events/search-gate-settled.event';
import { SearchPickDeclined } from '@replays/domain/events/search-pick-declined.event';
import {
  ASKED,
  finishedUndecided,
  GATE_ASKED,
  GATE_SEED,
  gatingAgain,
  SEED,
} from '@replays/domain/reopened-gates.fake-spec';
import {
  aSet,
  BY,
  later,
  NOW,
  replayFor,
  SEARCH_ID,
  slots,
} from '@replays/domain/replays.fake-spec';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import { Money } from '@replays/domain/value-objects/money.vo';
import { TeamJudge } from '@replays/domain/value-objects/team-judge.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const set = aSet(10);

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;
let noticed: SearchNotice[];
let advised: StationNotice[];

const theSearch = (): Search => {
  const search = memory.searches.get(SEARCH_ID.value);

  if (!search) {
    throw new Error('The search is gone');
  }

  return search;
};

const requests = () =>
  new StationSearchRequests(
    partial<StationChangeTests>({}),
    memory.searchRepository,
    new InMemoryConfigPullRequests(),
    partial<CanaryRepository>({}),
    memory.candidateRepository,
    CLOCK,
    TRANSACTION,
  );

const WAYS: Readonly<
  Record<string, { readonly why: string; readonly stop: () => Promise<void> }>
> = {
  'searches are turned off': {
    why: 'turned-off',
    stop: async () => {
      const live = suppliers.configs.live.bind(suppliers.configs);

      suppliers.configs.live = async (lineId, stationId) => {
        const read = await live(lineId, stationId);

        return read && { ...read, search: null };
      };
      await new TurnOffSearches(
        memory.searchRepository,
        suppliers.configs,
        TRANSACTION,
        CLOCK,
      ).lineChanged(set.station.lineId);
    },
  },
  'the request is withdrawn': {
    why: 'requested',
    stop: () =>
      requests().withdraw({
        workspaceId: theSearch().workspaceId.value,
        stationId: set.station.stationId.value,
        names: ['asked'],
      }),
  },
  'another judge is set': {
    why: 'judge-changed',
    stop: () =>
      new StopReplaysOfChangedJudge(
        memory.replayRepository,
        memory.searchRepository,
        judgesReading(() => ({
          status: 'set',
          judge: TeamJudge.of({
            harness: 'claude-code',
            profile: 'careful',
            model: 'claude-sonnet-5-5',
            effort: 'high',
          }),
          profile: A_JUDGE_PROFILE,
        })),
        TRANSACTION,
        CLOCK,
      ).judgeChanged(set.station.teamId),
  },
  'the station leaves': {
    why: 'station-gone',
    stop: () =>
      new DeleteSearches(
        memory.searchRepository,
        suppliers.dispatch,
        CLOCK,
        TRANSACTION,
      ).stationGone(set.id),
  },
};

const kept = async (search: Search): Promise<void> => {
  search.pullEvents();
  await memory.setRepository.add(set);
  await memory.searchRepository.add(search);
  memory.replays.set(
    SEED.value,
    replayFor(set, SEED.value, search.seed.candidateId.value, null, true),
  );
};

beforeEach(() => {
  memory = new InMemoryReplays();
  suppliers = new FakeSuppliers();
  noticed = [];
  advised = [];
});

describe('a finished search whose gate reopened', () => {
  it.each(Object.entries(WAYS))(
    'stays finished when %s, whether its gate waits for tasks or replays them',
    async (_way, { why, stop }) => {
      for (const search of [finishedUndecided(set), gatingAgain(set)]) {
        memory = new InMemoryReplays();
        await kept(search);
        await stop();

        expect(theSearch().current).toBe('finished');
        expect(theSearch().gateStoppedFor).toBe(why);
        expect(theSearch().pick).toMatchObject({ outcome: 'declined' });
        expect(memory.events.some((each) => each instanceof SearchEnded)).toBe(
          false,
        );
        expect(
          await requests().progress({
            workspaceId: search.workspaceId.value,
            stationId: set.station.stationId.value,
            name: 'asked',
          }),
        ).toMatchObject({ state: 'ended' });
      }
    },
  );

  it('is listed with the searches that run while its gate waits or replays, so a person can stop it, and no more once it is stopped', async () => {
    const listed = async () =>
      (
        await new ListRunningSearchesHandler(
          accessFor(memory, suppliers, false),
          memory.searchRepository,
          memory.replayRepository,
          { of: async () => 12 },
        ).execute(
          new ListRunningSearchesQuery(set.station.teamId.value, PERSON),
        )
      ).items;

    await kept(finishedUndecided(set));

    expect(await listed()).toEqual([
      expect.objectContaining({
        searchId: SEARCH_ID.value,
        state: 'finished',
        waitingFor: expect.stringContaining(
          'Waiting for 3 more failing runs',
        ) as unknown,
      }),
    ]);

    await memory.searchRepository.save(gatingAgain(set));

    expect(await listed()).toEqual([
      expect.objectContaining({
        searchId: SEARCH_ID.value,
        state: 'finished',
        waitingFor: null,
      }),
    ]);

    await memory.searchRepository.save(theSearch().turnOff(later(30)));

    expect(await listed()).toEqual([]);
  });

  it('cancels the replays its gate had not finished, once it is stopped', async () => {
    await kept(gatingAgain(set));
    for (const id of [GATE_SEED, GATE_ASKED]) {
      memory.replays.set(id, replayFor(set, id, ASKED.value, null));
    }

    const cancelling = new CancelSearch(
      memory.searchRepository,
      memory.whileRunsStart(),
      suppliers.dispatch,
      new CancelReplayRuns(suppliers.dispatch),
      CLOCK,
      TRANSACTION,
    );
    const settled = new SearchGateSettled(SEARCH_ID, theSearch().workspaceId);
    const states = () =>
      [GATE_SEED, GATE_ASKED].map((id) => memory.replays.get(id)?.current);

    await cancelling.gateSettled(settled);

    expect(states()).not.toContain('stopped');

    await memory.searchRepository.save(theSearch().turnOff(later(30)));
    await cancelling.gateSettled(settled);

    expect(states()).toEqual(['stopped', 'stopped']);
  });

  it('cancels the runs of its replays at their ceiling once a person stops it, its request is withdrawn or searches are turned off, and leaves them for any other way to stop', async () => {
    const ways = {
      ...Object.fromEntries(
        Object.entries(WAYS).map(([way, { stop }]) => [way, stop]),
      ),
      'a person stops it': async () =>
        memory.searchRepository.save(theSearch().stop(later(30), BY)),
    };
    const cancelledBy: Record<string, number> = {};

    for (const [way, stop] of Object.entries(ways)) {
      memory = new InMemoryReplays();
      suppliers = new FakeSuppliers();
      await kept(gatingAgain(set));

      const ids = [RunId.of('run_1'), RunId.of('run_2')];
      const over = replayFor(set, GATE_SEED, ASKED.value, null)
        .reserving(slots(2), () => present(ids.shift()), NOW)
        .spentSoFarAt(Money.of(100, 'USD'), Money.of(1, 'USD'), NOW);

      memory.replays.set(GATE_SEED, over);

      const cancelling = new CancelSearch(
        memory.searchRepository,
        memory.replayRepository,
        suppliers.dispatch,
        new CancelReplayRuns(suppliers.dispatch),
        CLOCK,
        TRANSACTION,
      );
      const settled = new SearchGateSettled(SEARCH_ID, theSearch().workspaceId);

      await cancelling.gateSettled(settled);
      expect(suppliers.dispatch.cancelled).toEqual([]);

      await stop();
      suppliers.dispatch.cancelled = [];
      await cancelling.gateSettled(settled);
      cancelledBy[way] = suppliers.dispatch.cancelled.length;
      expect(memory.replays.get(GATE_SEED)?.current).toBe('ceiling-reached');
    }

    expect(cancelledBy).toEqual({
      'searches are turned off': 2,
      'the request is withdrawn': 2,
      'another judge is set': 0,
      'the station leaves': 0,
      'a person stops it': 2,
    });
  });

  it('tells the person who asked why it stopped, not that too few tasks came', async () => {
    await kept(finishedUndecided(set).turnOff(later(30)));

    const noticing = new NoticeSearchResults(
      memory.searchRepository,
      new InMemoryConfigPullRequests(),
      memory.candidateRepository,
      memory.replayRepository,
      new SetHealths(
        suppliers.configs,
        memory.replayRepository,
        memory.candidateRepository,
      ),
      new SearchFindings(suppliers.trialableRuns),
      suppliers.lines,
      {
        notify: async (notice) => {
          noticed.push(notice);
        },
        advise: async (notice) => {
          advised.push(notice);
        },
        adviseUntilEnded: async (notice) => {
          advised.push(notice);
        },
        endAdvice: async () => undefined,
      },
      { caveatAt: async () => null },
    );
    const declined = new SearchPickDeclined(
      SEARCH_ID,
      theSearch().workspaceId,
      'inconclusive',
    );

    await noticing.requestersOfDecline(declined);
    await noticing.pickDeclined(declined);

    expect(noticed).toHaveLength(1);
    expect(noticed[0]?.headline).toBe(
      'Search stopped before producing a result for the Build station',
    );
    expect(noticed[0]?.points[0]).toBe(
      'A person turned off search for the station.',
    );
    expect(advised).toEqual([]);
  });
});
