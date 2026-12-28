// The searches a station starts by itself, while servers die or look at once, a step fails or a person starts one.
//
//   its server dies once the start is noted    // → a later look takes the start back and starts one
//   two servers look at once                   // → one search, and the month holds one ceiling
//   a person starts one meanwhile              // → the station starts none beside it
import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import { AutoSearches } from '@replays/application/services/auto-searches.service';
import { CheckSearchReadiness } from '@replays/application/services/check-search-readiness.service';
import { PendingSearchSteps } from '@replays/application/services/pending-search-steps.service';
import {
  calibrationsFor,
  FakeSuppliers,
  IDS,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  QUIET,
  refreshingFor,
  snapshotsFor,
  TRANSACTION,
  usageFor,
  withAcceptedChanges,
} from '@replays/application/services/replays.fake-spec';
import type { SearchMonths } from '@replays/application/services/search-months.service';
import { SetHealths } from '@replays/application/services/set-healths.service';
import { StartSearch } from '@replays/application/services/start-search.service';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import {
  aBudget,
  aSearch,
  aSet,
  BY,
  LIVE_FINGERPRINT,
  LIVE_HASHES,
  NOW,
  sha256,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { Servers } from './servers';

const HOUR = 60 * 60_000;

const DAY = 24 * HOUR;

const CEILING = 10;

const PERIOD_DAYS = 7;

const POINTS = [
  'once its config is read',
  'before its month is asked',
  'before the start is noted',
  'before the search is kept',
  'before the start is settled',
] as const;

const KINDS = [
  'its server dies',
  'a step fails',
  'another server looks too',
  'a person starts one',
] as const;

interface Incident {
  readonly kind: (typeof KINDS)[number];
  readonly point: (typeof POINTS)[number];
}

interface History {
  readonly holds: 'nothing' | 'searches are off' | 'a pull request is open';
  // Each waits for the one before it, then for its point; one whose point never comes happens afterwards.
  readonly incidents: readonly Incident[];
}

const INCIDENTS: readonly Incident[] = KINDS.flatMap((kind) =>
  POINTS.map((point) => ({ kind, point })),
);

const histories: readonly History[] = [
  ...[
    [],
    ...INCIDENTS.map((each) => [each]),
    ...INCIDENTS.flatMap((first) => INCIDENTS.map((second) => [first, second])),
  ].map((incidents) => ({ holds: 'nothing' as const, incidents })),
  ...(['searches are off', 'a pull request is open'] as const).flatMap(
    (holds) =>
      [
        [],
        ...INCIDENTS.filter(
          ({ kind, point }) =>
            kind !== 'a person starts one' && point === POINTS[0],
        ).map((each) => [each]),
      ].map((incidents) => ({ holds, incidents })),
  ),
];

const BY_A_PERSON = SearchId.of('search_of_a_person');

const policyOf = (enabled: boolean): SearchPolicy =>
  SearchPolicy.of({
    enabled,
    monthlyCeiling: 5 * CEILING,
    currency: 'USD',
    ceiling: CEILING,
    periodMilliseconds: PERIOD_DAYS * DAY,
    onAlert: true,
    cooldownMilliseconds: 3 * DAY,
    agent: null,
    iterations: 2,
    repeats: null,
    objective: null,
    requestsPerDay: 3,
  });

oracleProperty({
  id: 'search-automatic-starts',
  law: {
    statement:
      'A station that is due starts one search by itself, whatever comes between: a server that dies at any step, a step that fails, two servers that look at once. No two searches ever hold a station, also when a person starts one while Spotlight does, and then the station starts none of its own. Once all is settled, within two hours, the month of the line holds the ceiling of that one search and nothing for a start that came to nothing. The next search starts a period after the first, and not before. A station whose searches are off, or that has a config pull request open, starts none.',
    authority:
      "start-search.service.ts, at started, which looks for an active search of the station once the set is locked; pending-search-steps.service.ts, whose steps are taken back once their lease ends; auto-searches.spec.ts: 'starts a search on schedule', 'skips while a config pull request of the station is open, and waits while it is searched', 'starts no search at a station whose policy is off'. line-search-budget.aggregate.ts, at ADMISSION_LEASE_MS, for an admission that came to nothing.",
    limits:
      'One station of one line, with a written ceiling and room in its month, a set that is ready and searches that end after two hours. A search of a person is one that is simply there: how it is started is in station-change-requests. What comes between comes before a lock, never inside a transaction. What a start that failed held is looked at once its lease is over, not that it is given back at once. That a team has two scheduled searches at once is looked at before the start only, so two stations that start at the very same moment can pass it by one. When a search may start is in search-timetable.',
  },
  owns: [
    'src/contexts/replays/application/services/auto-searches.service.ts#AutoSearches.processDue',
    'src/contexts/replays/application/services/start-search.service.ts#StartSearch.begin',
    'src/contexts/replays/application/services/pending-search-steps.service.ts#PendingSearchSteps.processDue',
    'src/contexts/replays/domain/services/search-schedule.ts#dueVerdict',
  ],
  histories,
  label: ({ holds, incidents }) =>
    [
      ...(holds === 'nothing' ? [] : [holds]),
      ...incidents.map(({ kind, point }) => `${kind} ${point}`),
    ].join('; ') || 'nothing',
  model: ({ holds, incidents }) => {
    const persons = incidents.some(
      ({ kind }) => kind === 'a person starts one',
    );

    return {
      // Which of the two is first is not a matter of this law.
      byItself: holds !== 'nothing' ? 0 : persons ? null : 1,
      active: holds === 'nothing' ? 1 : 0,
      held: holds === 'nothing' ? CEILING : 0,
      // The days after the first look on which another one starts.
      later: holds !== 'nothing' ? [] : persons ? null : [PERIOD_DAYS],
    };
  },
  driver: noting(async ({ holds, incidents }: History, observe) => {
    const memory = new InMemoryReplays();
    const suppliers = new FakeSuppliers();
    const pullRequests = new InMemoryConfigPullRequests();
    const servers = new Servers();
    const left = [...incidents];
    const policy = policyOf(holds !== 'searches are off');
    const set = aSet(10);
    const unexpected: string[] = [];
    let now = NOW;
    let mostActive = 0;
    const clock = { now: () => now, sleep: async () => {} };
    const live = {
      lineKey: 'delivery',
      block: StationBlock.of({ key: 'build', name: 'Build', kind: 'work' }),
      fingerprint: LIVE_FINGERPRINT,
      agentFingerprint: LIVE_FINGERPRINT,
      scoring: CandidateScoring.of({
        checksChanges: true,
        judge: JudgeCriteria.of({ claims: [] }),
        rubricVersion: null,
      }),
      hashes: LIVE_HASHES,
      threshold: null,
      search: policy,
      agent: SearchAgent.of({
        harness: 'claude-code',
        model: 'opus',
        effort: null,
      }),
    };

    suppliers.configs.live = async () => live;
    await memory.setRepository.add(
      withAcceptedChanges(suppliers.insights, set),
    );
    await memory.scheduleRepository.add(
      StationSearchSchedule.create({
        station: STATION,
        setId: set.id,
        at: NOW,
      }),
    );
    if (holds === 'a pull request is open') {
      await pullRequests.add(
        ConfigPullRequest.pick({
          id: ConfigPullRequestId.of('pr_1'),
          searchId: SearchId.of('search_earlier'),
          candidateId: CandidateId.of('candidate_one'),
          station: STATION,
          stationKey: 'build',
          candidateName: CandidateName.rehydrate('one'),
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

    const active = () =>
      [...memory.searches.values()].filter((each) => each.holdsStation);
    const counted = () => {
      mostActive = Math.max(mostActive, active().length);
    };
    const at = async (point: Incident['point']): Promise<void> => {
      counted();
      if (left.length > 0 && left[0].point === point) {
        const [{ kind }] = left.splice(0, 1);

        await happens(kind);
      }
    };
    const stepsOf = (point: boolean) =>
      new PendingSearchSteps(
        {
          ...memory.scheduleRepository,
          locked: async (station) => {
            if (point) {
              await at('before the start is settled');
            }

            return memory.scheduleRepository.locked(station);
          },
        },
        memory.searchRepository,
        memory.budgetRepository,
        snapshotsFor(memory, suppliers),
        clock,
        TRANSACTION,
        QUIET,
      );
    const look = (): Promise<void> => {
      const configs = partial<StationConfigs>({
        live: async (line, station) => {
          const found =
            line.equals(STATION.lineId) && station.equals(STATION.stationId)
              ? live
              : null;

          await at('once its config is read');

          return found;
        },
      });

      return servers.work(() =>
        new AutoSearches(
          memory.scheduleRepository,
          memory.setRepository,
          memory.searchRepository,
          pullRequests,
          refreshingFor(memory, suppliers),
          new CheckSearchReadiness(
            memory.setRepository,
            memory.searchRepository,
            new SetHealths(
              suppliers.configs,
              memory.replayRepository,
              memory.candidateRepository,
            ),
            suppliers.dispatch,
            calibrationsFor(memory, suppliers),
            memory.months(),
            { sha256 },
            IDS,
            clock,
          ),
          new StartSearch(
            snapshotsFor(memory, suppliers),
            stepsOf(true),
            {
              ...memory.setRepository,
              locked: async (id) => {
                await at('before the search is kept');

                return memory.setRepository.locked(id);
              },
            },
            memory.searchRepository,
            {
              ...memory.scheduleRepository,
              locked: async (station) => {
                await at('before the start is noted');

                return memory.scheduleRepository.locked(station);
              },
            },
            memory.budgetRepository,
            partial<SearchMonths>({
              ceilingsOf: async (line, its, when) => {
                await at('before its month is asked');

                return memory.months().ceilingsOf(line, its, when);
              },
              opened: (line, currency, when) =>
                memory.months().opened(line, currency, when),
            }),
            { sha256 },
            IDS,
            clock,
            TRANSACTION,
            judgesReading(),
            usageFor(memory),
          ),
          configs,
          clock,
          TRANSACTION,
          {
            ...QUIET,
            warn: (fields: { readonly error?: unknown }) => {
              const said = String(fields.error);

              if (!said.includes('503')) {
                unexpected.push(said);
              }
            },
          },
          { of: async () => ({ kind: 'matches' }) },
        ).processDue(),
      );
    };
    const happens = async (kind: Incident['kind']): Promise<void> => {
      switch (kind) {
        case 'its server dies':
          return servers.working ? servers.dies() : undefined;
        case 'a step fails':
          if (servers.working) {
            throw new Error('The store answered 503');
          }
          return undefined;
        case 'another server looks too':
          return look();
        case 'a person starts one':
          if (active().length === 0) {
            await memory.searchRepository.add(
              aSearch({
                id: BY_A_PERSON.value,
                set,
                requestedBy: 'user_1',
                budget: aBudget({ ceiling: CEILING }),
                at: now,
              }),
            );
          }
          return undefined;
      }
    };
    const later = async (ms: number): Promise<void> => {
      now = new Date(NOW.getTime() + ms);
      await stepsOf(false).processDue();
      await look();
      counted();
    };
    const itsOwn = () =>
      [...memory.searches.values()].filter(
        (each) => !each.id.equals(BY_A_PERSON),
      );

    await look();
    for (const { kind } of left.splice(0)) {
      await happens(kind);
    }
    counted();
    await later(HOUR + 60_000);
    await later(2 * HOUR + 120_000);
    observe('by itself', itsOwn().length);
    observe('active', active().length);

    const { tally } = await memory.months().of(STATION.lineId, policy, now);

    observe('held', tally.search.amount);

    // The search ends, and the station is looked at on each day after.
    for (const each of active()) {
      await memory.searchRepository.save(each.turnOff(now));
    }

    const days: number[] = [];

    for (let day = 1; day <= PERIOD_DAYS + 3; day += 1) {
      const before = memory.searches.size;

      await later(day * DAY + 3 * HOUR);
      if (memory.searches.size > before) {
        days.push(day);
      }
      for (const each of active()) {
        await memory.searchRepository.save(each.turnOff(now));
      }
    }
    observe('later', days);
    observe('most active', Math.max(1, mostActive));
    observe('unexpected', unexpected);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no failure', seen(observations, 'error'), null) ??
    differs('unexpected', 'no failure', seen(observations, 'unexpected'), []) ??
    differs(
      'most active',
      'one search holds the station',
      seen(observations, 'most active'),
      1,
    ) ??
    differs(
      'active',
      'a station that is due is searched',
      seen(observations, 'active'),
      expected.active,
    ) ??
    differs(
      'held',
      'the month holds one ceiling',
      seen(observations, 'held'),
      expected.held,
    ) ??
    (expected.byItself === null
      ? null
      : differs(
          'by itself',
          'it starts one by itself',
          seen(observations, 'by itself'),
          expected.byItself,
        )) ??
    (expected.later === null
      ? null
      : differs(
          'later',
          'the next one starts a period later',
          seen(observations, 'later'),
          expected.later,
        )) ??
    pass,
  calibrations: [
    {
      name: 'two searches at once',
      law: 'one search holds the station',
      history: { enumerated: 0 },
      corrupt: saying('most active', 2),
    },
    {
      name: 'a ceiling held twice',
      law: 'the month holds one ceiling',
      history: { enumerated: 0 },
      corrupt: saying('held', 2 * CEILING),
    },
  ],
});
