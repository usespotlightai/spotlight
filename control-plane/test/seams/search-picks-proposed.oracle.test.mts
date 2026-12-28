// Two searches of a station each picked a candidate, and the news of the picks comes, while servers die or hear it at once.
//
//   the news of a pick comes twice             // → one config pull request is asked for
//   the other pick has the station meanwhile   // → this pick is taken back, and waits for its turn
//   the other's pull request is given up       // → the station is free for this one
//   news of a pick that was taken back comes   // → nothing is opened by it, also once the station is free
import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import { PickSearchCandidates } from '@replays/application/services/pick-search-candidates.service';
import {
  calibrationsFor,
  CLOCK,
  FakeSuppliers,
  IDS,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  QUIET,
  signalsShowing,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { SearchThresholds } from '@replays/application/services/search-thresholds.service';
import { SetHealths } from '@replays/application/services/set-healths.service';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import { PullRequestOpenAtStationError } from '@replays/domain/exceptions/pull-request-open-at-station.error';
import { SearchVersionConflictError } from '@replays/domain/exceptions/search-version-conflict.error';
import {
  aSearch,
  BY,
  later,
  NOW,
  searchRunIds,
  STATION,
} from '@replays/domain/replays.fake-spec';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { scoreOf, SEED } from './searches-in-memory';
import { Servers } from './servers';

const POINTS = [
  'once the search is read',
  'before an open one is looked for',
  'before it is asked for',
  'before the pick is taken back',
] as const;

const KINDS = [
  'its server dies',
  'the step fails',
  'another server hears the news too',
  'the news of the other pick comes',
  'the open pull request is given up',
  'its search is deleted',
] as const;

const BEGINS = [
  'the station is free',
  'a pull request is open there',
  'the picks were made again',
] as const;

interface Incident {
  readonly kind: (typeof KINDS)[number];
  readonly point: (typeof POINTS)[number];
}

interface History {
  readonly begins: (typeof BEGINS)[number];
  // Each waits for the one before it, then for its point; one whose point never comes does not happen.
  readonly incidents: readonly Incident[];
  // Long after, when nothing is open at the station any more, all the news comes once more.
  readonly isLate: boolean;
}

const INCIDENTS: readonly Incident[] = KINDS.flatMap((kind) =>
  POINTS.map((point) => ({ kind, point })),
);

const histories: readonly History[] = BEGINS.flatMap((begins) =>
  [
    [],
    ...INCIDENTS.map((each) => [each]),
    ...INCIDENTS.flatMap((first) => INCIDENTS.map((second) => [first, second])),
  ].flatMap((incidents) =>
    [false, true].map((isLate) => ({ begins, incidents, isLate })),
  ),
);

const NAMES = ['one', 'two'] as const;

type Name = (typeof NAMES)[number];

const candidateIn = (name: Name): CandidateId =>
  CandidateId.of(`candidate_of_${name}`);

const charged = { spent: Money.of(1, 'USD'), unpriced: 0 };

// A search that ended with its one candidate picked.
const pickedIn = (name: Name, repicked: boolean): Search => {
  const runIds = searchRunIds();
  const replayId = ReplayId.of(`replay_of_${name}`);
  let search = aSearch({ id: `search_${name}` })
    .recordReplayEndState(SEED, 'finished', charged, NOW, runIds, true)
    .acceptProposal(
      RunId.of('search_run_1'),
      {
        candidateId: candidateIn(name),
        name: CandidateName.searched(name),
        replayId,
      },
      null,
    )
    .recordReplayEndState(
      replayId,
      'finished',
      charged,
      later(1),
      runIds,
      true,
    );

  while (search.activeRun) {
    const run = search.activeRun;

    search = search
      .recordRunEnd(run, { failed: false, started: true }, later(2), runIds)
      .recordAgentSpend(run, ModelSpent.of([], 0), later(2), runIds);
  }

  return search
    .heldOutFrom(
      { seed: scoreOf(search.seed.candidateId, SEED, true), candidates: [] },
      () => ReplayId.of('replay_held_out'),
      later(3),
    )
    .picked(
      {
        outcome: 'picked',
        candidateId: candidateIn(name),
        forCanary: true,
        ...(repicked ? { repicked } : {}),
      },
      later(4),
    );
};

// The search as the database hands it out: a copy at the version it is kept at.
const searchAt = (search: Search, version: number): Search =>
  Search.rehydrate({
    id: search.id,
    station: search.station,
    setId: search.setId,
    agent: search.agent,
    budget: search.budget,
    objective: search.objective,
    aim: search.aim,
    gate: search.gate,
    split: search.split,
    calibrates: search.calibrates,
    seed: search.seed,
    iterations: search.iterations,
    stage: search.stage,
    asks: search.asks,
    trigger: search.trigger,
    startedAt: search.startedAt,
    judgeSpends: [],
    version,
  });

oracleProperty({
  id: 'search-picks-proposed',
  law: {
    statement:
      'A pick of a search has at most one config pull request, so at most one canary, however often, how late and at how many servers its news comes, and a station never has two that are open. At the end each pick has its pull request and stays the pick, or has none and is taken back to wait for its turn: none stays a pick with nothing on its way. A pick that has its pull request keeps the canary it was meant for. Old news of a pick that was taken back opens nothing, also once the station is free: the pick has its turn when it is made again, on the live config as it is then. A search that was deleted asks for nothing. While nothing is open at the station, the first of two picks gets its pull request.',
    authority:
      "pick-search-candidates.service.ts, at candidatePicked and opened; config-pull-requests.spec.ts: 'opens one pull request as Spotlight however often the pick is heard', 'withdraws a pick as pull-request-open when another config pull request is open at its station, so it waits for that one (R11-P1-104)'.",
    limits:
      'Two searches of one station whose picks are made; which candidate is picked is in search-scores and search-gate-rounds. News comes again until it is heard to its end, as events do. That a station holds one open pull request is kept by an index of the database, assumed here. That one server at a time holds a search is kept by a lock of the database, assumed here too. After a pull request was given up, how many more are asked for is only bounded: one for each that was given up, as it hangs on which news came before that. How a pick that waits is made again is in the specs of waiting picks.',
  },
  owns: [
    'src/contexts/replays/application/services/pick-search-candidates.service.ts#PickSearchCandidates.candidatePicked',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.pickWithdrawn',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.pickOpened',
  ],
  histories,
  label: ({ begins, incidents, isLate }) =>
    [
      begins,
      ...incidents.map(({ kind, point }) => `${kind} ${point}`),
      ...(isLate ? ['all of it once more, long after'] : []),
    ].join('; '),
  model: ({ begins }) => ({ begins }),
  driver: noting(async ({ begins, incidents, isLate }: History, observe) => {
    const memory = new InMemoryReplays();
    const suppliers = new FakeSuppliers();
    const pullRequests = new InMemoryConfigPullRequests();
    const servers = new Servers();
    const left = [...incidents];
    let mostOpen = 0;
    let givenUp = 0;
    const others: Record<Name, Name> = { one: 'two', two: 'one' };
    // The search that a transaction holds, and what waits for it to end.
    let held: Name | null = null;
    const waiting: (() => Promise<void>)[] = [];
    const onceFree = async (
      name: Name,
      work: () => Promise<void>,
    ): Promise<void> => {
      if (held === name) {
        waiting.push(work);
      } else {
        await work();
      }
    };
    const freed = async (): Promise<void> => {
      held = null;
      for (const work of waiting.splice(0)) {
        await work();
      }
    };
    const searchOf = (name: Name): Search | null =>
      memory.searches.get(`search_${name}`) ?? null;
    const read = (id: SearchId): Search | null => {
      const found = memory.searches.get(id.value);

      return found ? searchAt(found, found.version) : null;
    };
    const openOnes = () =>
      [...pullRequests.stored.values()].filter((each) => each.isOpen);
    const at = async (point: Incident['point'], name: Name): Promise<void> => {
      if (left.length > 0 && left[0].point === point) {
        const [{ kind }] = left.splice(0, 1);

        await happens(kind, name);
      }
    };
    const hears = async (name: Name): Promise<boolean> => {
      let isHeard = false;

      await servers.work(async () => {
        await new PickSearchCandidates(
          partial<SearchRepository>({
            find: async (id) => {
              const found = read(id);

              await at('once the search is read', name);

              return found;
            },
            locked: async (id) => {
              if (held !== name) {
                await at('before the pick is taken back', name);
                held = name;
              }

              return read(id);
            },
            save: async (search) => {
              if (read(search.id)?.version !== search.version) {
                throw new SearchVersionConflictError(search.id.value);
              }
              memory.searches.set(
                search.id.value,
                searchAt(search, search.version + 1),
              );
            },
          }),
          memory.replayRepository,
          partial<ConfigPullRequestRepository>({
            forCandidate: (search, candidate) =>
              pullRequests.forCandidate(search, candidate),
            openAtStation: async (station) => {
              await at('before an open one is looked for', name);

              return pullRequests.openAtStation(station);
            },
            add: async (added) => {
              await at('before it is asked for', name);
              if (await pullRequests.openAtStation(added.station.stationId)) {
                throw new PullRequestOpenAtStationError(
                  added.station.stationId,
                );
              }
              await pullRequests.add(added);
              mostOpen = Math.max(mostOpen, openOnes().length);
            },
          }),
          memory.candidateRepository,
          memory.scheduleRepository,
          new SetHealths(
            suppliers.configs,
            memory.replayRepository,
            memory.candidateRepository,
          ),
          signalsShowing(),
          suppliers.lines,
          new SearchThresholds(
            memory.setRepository,
            suppliers.lines,
            calibrationsFor(memory, suppliers),
          ),
          suppliers.configs,
          judgesReading(),
          IDS,
          CLOCK,
          {
            ...TRANSACTION,
            inTransaction: async (work) => {
              try {
                return await work();
              } finally {
                await freed();
              }
            },
          },
          QUIET,
        ).candidatePicked(
          new SearchCandidatePicked(
            SearchId.of(`search_${name}`),
            STATION.workspaceId,
            candidateIn(name),
          ),
        );
        isHeard = true;
      });
      // The transaction of a server that died is over too.
      if (held === name) {
        await freed();
      }

      return isHeard;
    };
    // News that fails or whose server dies comes again.
    const delivered = async (name: Name): Promise<void> => {
      for (let time = 0; time < 4; time += 1) {
        const isHeard = await hears(name).catch((error: unknown) => {
          if (!String(error).includes('503')) {
            throw error;
          }

          return false;
        });

        if (isHeard) {
          return;
        }
      }
    };
    const happens = async (
      kind: Incident['kind'],
      name: Name,
    ): Promise<void> => {
      switch (kind) {
        case 'its server dies':
          return servers.dies();
        case 'the step fails':
          throw new Error('The store answered 503');
        case 'another server hears the news too':
          return onceFree(name, () => delivered(name));
        case 'the news of the other pick comes':
          return onceFree(others[name], () => delivered(others[name]));
        case 'its search is deleted':
          return onceFree(name, async () => {
            memory.searches.delete(`search_${name}`);
          });
        case 'the open pull request is given up': {
          const open = firstOf(openOnes());

          if (open) {
            givenUp += 1;
            await pullRequests.save(
              open.failed(
                ConfigPullRequestReason.noSource('delivery'),
                later(5),
              ),
            );
          }
          return undefined;
        }
      }
    };

    for (const name of NAMES) {
      memory.searches.set(
        `search_${name}`,
        pickedIn(name, begins === 'the picks were made again'),
      );
    }
    if (begins === 'a pull request is open there') {
      await pullRequests.add(
        ConfigPullRequest.pick({
          id: ConfigPullRequestId.of('pr_earlier'),
          searchId: SearchId.of('search_earlier'),
          candidateId: CandidateId.of('candidate_earlier'),
          station: STATION,
          stationKey: 'build',
          candidateName: CandidateName.rehydrate('earlier'),
          lineKey: 'delivery',
          source: {
            repository: Repository.of('acme/platform'),
            path: 'teams/core/delivery.tf',
          },
          at: NOW,
          by: BY,
        }),
      );
    }

    await delivered('one');
    await delivered('two');
    // Each comes once more, after all; not where something came between, as that would put right what went wrong.
    if (incidents.length === 0) {
      await delivered('one');
      await delivered('two');
    }

    const mine = (name: Name) =>
      [...pullRequests.stored.values()].filter((each) =>
        each.searchId?.equals(SearchId.of(`search_${name}`)),
      );

    const asked = () => NAMES.map((name) => mine(name).length);
    const before = asked();

    if (isLate) {
      for (const open of openOnes()) {
        await pullRequests.save(
          open.failed(ConfigPullRequestReason.noSource('delivery'), later(6)),
        );
      }
      await delivered('two');
      await delivered('one');
    }

    observe('asked for', asked());
    observe(
      'asked for late',
      asked().map((each, at) => each - (before[at] ?? 0)),
    );
    observe(
      'canaries',
      NAMES.map((name) => searchOf(name)?.goesToCanary ?? null),
    );
    observe('gone', NAMES.filter((name) => searchOf(name) === null).length);
    observe(
      'picks',
      NAMES.map((name) => {
        const search = searchOf(name);

        if (!search) {
          return 'gone';
        }

        return search.pickedCandidate
          ? search.pick?.outcome === 'picked' && search.pick.repicked
            ? 'to open'
            : 'picked'
          : search.waitsForPullRequest
            ? 'waits'
            : 'lost';
      }),
    );
    observe('given up', givenUp);
    observe('most open', Math.max(mostOpen, openOnes().length) <= 1);
  }),
  check: (_history, observations, expected): Verdict => {
    const asked = seen(observations, 'asked for');
    const picks = seen(observations, 'picks');
    const said: readonly unknown[] = Array.isArray(picks) ? picks : [];
    const counts = Array.isArray(asked) ? asked.map(Number) : [];
    const all = counts.reduce((sum, each) => sum + each, 0);
    const first =
      expected.begins === 'a pull request is open there' ||
      seen(observations, 'gone') === NAMES.length
        ? 0
        : 1;
    // Each one that was given up left the station free for one more pick, which may have been heard before that.
    const most =
      (expected.begins === 'a pull request is open there' ? 0 : 1) +
      Number(seen(observations, 'given up'));

    return (
      differs('error', 'no failure', seen(observations, 'error'), null) ??
      differs(
        'asked for',
        'one pull request for a pick',
        counts.map((each) => each > 1),
        [false, false],
      ) ??
      differs(
        'most open',
        'one open at a station',
        seen(observations, 'most open'),
        true,
      ) ??
      differs(
        'asked for',
        'the first pick has the free station',
        all,
        Math.min(most, Math.max(first, all)),
      ) ??
      differs(
        'picks',
        'a pick has its pull request, or waits',
        picks,
        counts.map((each, at) =>
          said[at] === 'gone' ? 'gone' : each === 1 ? 'picked' : 'waits',
        ),
      ) ??
      differs(
        'asked for late',
        'old news opens nothing',
        seen(observations, 'asked for late'),
        [0, 0],
      ) ??
      differs(
        'canaries',
        'a pick with its pull request keeps its canary',
        seen(observations, 'canaries'),
        counts.map((each, at) => (said[at] === 'gone' ? null : each === 1)),
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'one that old news opened',
      law: 'old news opens nothing',
      history: { enumerated: 0 },
      corrupt: saying('asked for late', [0, 1]),
    },
    {
      name: 'a pull request without its canary',
      law: 'a pick with its pull request keeps its canary',
      history: { enumerated: 0 },
      corrupt: saying('canaries', [false, false]),
    },
    {
      name: 'two for a pick',
      law: 'one pull request for a pick',
      history: { enumerated: 0 },
      corrupt: saying('asked for', [2, 0]),
    },
    {
      name: 'a pick with nothing on its way',
      law: 'a pick has its pull request, or waits',
      history: { enumerated: 0 },
      corrupt: saying('picks', ['picked', 'picked']),
    },
  ],
});
