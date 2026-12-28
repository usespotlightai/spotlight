// Two searches of a station each picked a candidate, and the news of the picks comes, while servers die or hear it at once.
//
//   the news of a pick comes twice             // → one config pull request is asked for
//   the other pick has the station meanwhile   // → this pick is taken back, and waits for its turn
//   the other's pull request is given up       // → the station is free for this one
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
}

const INCIDENTS: readonly Incident[] = KINDS.flatMap((kind) =>
  POINTS.map((point) => ({ kind, point })),
);

const histories: readonly History[] = BEGINS.flatMap((begins) =>
  [
    [],
    ...INCIDENTS.map((each) => [each]),
    ...INCIDENTS.flatMap((first) => INCIDENTS.map((second) => [first, second])),
  ].map((incidents) => ({ begins, incidents })),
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
        ...(repicked ? { repicked } : {}),
      },
      later(4),
    );
};

// News that comes when the pick it tells of does not stand any more, or while another server asks for the same: Spotlight does not see either. That is a bug, told in the limits: a pick may then be said to wait though it has its pull request, and nothing else.
const mayActOnOldNews = ({ begins, incidents }: History): boolean => {
  const kinds = incidents.map(({ kind }) => kind);
  const isGivenUp = kinds.includes('the open pull request is given up');
  const isHeardAtOnce = kinds.includes('another server hears the news too');

  return begins === 'a pull request is open there'
    ? isGivenUp &&
        (isHeardAtOnce || kinds.includes('the news of the other pick comes'))
    : (isHeardAtOnce &&
        incidents.some(
          ({ kind, point }) =>
            kind === 'another server hears the news too' &&
            (point === 'before an open one is looked for' ||
              (point === 'before the pick is taken back' && isGivenUp)),
        )) ||
        // The other of the other pick is this one.
        (incidents.length > 1 &&
          kinds.every((kind) => kind === 'the news of the other pick comes') &&
          incidents[0].point === 'before an open one is looked for');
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
      'A pick of a search has at most one config pull request, however often and at how many servers its news comes, and a station never has two that are open. At the end each pick has its pull request and stays the pick, or has none and is taken back to wait for its turn: none stays a pick with nothing on its way. While nothing is open at the station, the first of two picks gets its pull request.',
    authority:
      "pick-search-candidates.service.ts, at candidatePicked and opened; config-pull-requests.spec.ts: 'opens one pull request as Spotlight however often the pick is heard', 'withdraws a pick as pull-request-open when another config pull request is open at its station, so it waits for that one (R11-P1-104)'.",
    limits:
      'Two searches of one station whose picks are made; which candidate is picked is in search-scores and search-gate-rounds. News comes again until it is heard to its end, as events do. That a station holds one open pull request is kept by an index of the database, assumed here. Two things do not hold: in the histories where they can come, a pick may be said to wait though it has its pull request. When the same news is heard at two servers and one asks for the pull request before the other looks for an open one, the other takes the pick back though its own pull request is the open one. And old news of a pick that was taken back opens its pull request once the station is free, without another look at the pick. After a pull request was given up, how many more are asked for is only bounded: one for each that was given up, as it hangs on which news came before that. How a pick that waits is made again is in the specs of waiting picks.',
  },
  owns: [
    'src/contexts/replays/application/services/pick-search-candidates.service.ts#PickSearchCandidates.candidatePicked',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.pickWithdrawn',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.pickOpened',
  ],
  histories,
  label: ({ begins, incidents }) =>
    [begins, ...incidents.map(({ kind, point }) => `${kind} ${point}`)].join(
      '; ',
    ),
  model: (history) => ({
    begins: history.begins,
    mayBeSaidToWait: mayActOnOldNews(history),
  }),
  driver: noting(async ({ begins, incidents }: History, observe) => {
    const memory = new InMemoryReplays();
    const suppliers = new FakeSuppliers();
    const pullRequests = new InMemoryConfigPullRequests();
    const servers = new Servers();
    const left = [...incidents];
    let mostOpen = 0;
    let givenUp = 0;
    const others: Record<Name, Name> = { one: 'two', two: 'one' };
    const searchOf = (name: Name): Search => {
      const found = memory.searches.get(`search_${name}`);

      if (!found) {
        throw new Error('The search is gone');
      }

      return found;
    };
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
      // What it asked for is kept once its transaction ends, so nothing comes between.
      let isAsking = false;

      await servers.work(async () => {
        await new PickSearchCandidates(
          partial<SearchRepository>({
            find: async (id) => {
              const found = read(id);

              await at('once the search is read', name);

              return found;
            },
            locked: async (id) => {
              if (!isAsking) {
                await at('before the pick is taken back', name);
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
              isAsking = true;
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
                isAsking = false;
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
          return delivered(name);
        case 'the news of the other pick comes':
          return delivered(others[name]);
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

    observe(
      'asked for',
      NAMES.map((name) => mine(name).length),
    );
    observe(
      'picks',
      NAMES.map((name) => {
        const search = searchOf(name);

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
    const first = expected.begins === 'a pull request is open there' ? 0 : 1;
    // Each one that was given up left the station free for one more pick, which may have been heard before that.
    const most = first + Number(seen(observations, 'given up'));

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
          each === 1 && !(expected.mayBeSaidToWait && said[at] === 'waits')
            ? 'picked'
            : 'waits',
        ),
      ) ??
      pass
    );
  },
  calibrations: [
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
