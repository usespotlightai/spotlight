// The agent run that a search asks for, while servers die, hear the news twice or fail to queue it, and the search ends.
//
//   its server dies once the run is queued     // → the news comes again, and queues no other
//   a person stops the search meanwhile        // → its own server cancels the run it queued
//   two servers take what a person requested   // → each requested candidate is replayed once
import type { LinesPort } from '@replays/application/ports/lines.port';
import type { RunsPort } from '@replays/application/ports/runs.port';
import type { SearchLessonsPort } from '@replays/application/ports/search-lessons.port';
import { CancelSearch } from '@replays/application/services/cancel-search.service';
import { DispatchSearchIteration } from '@replays/application/services/dispatch-search-iteration.service';
import {
  FakeLines,
  IDS,
} from '@replays/application/services/replays.fake-spec';
import { SearchRunDispatch } from '@replays/application/services/search-run-dispatch.service';
import type { SetHealths } from '@replays/application/services/set-healths.service';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchDeleted } from '@replays/domain/events/search-deleted.event';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { aSearch, BY, NOW, SEARCH_ID } from '@replays/domain/replays.fake-spec';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { ReplaysRequester } from '@replays/domain/value-objects/replays-requester.vo';
import { RunOrderConflictError } from '@runs/domain/exceptions/run-order-conflict.error';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  agentRuns,
  ended,
  PATTERN,
  patternSearch,
  reproduced,
  SEED,
  stored,
} from './searches-in-memory';
import { Servers } from './servers';

const POINTS = [
  'once the search is read',
  'while its briefing is written',
  'before the run is queued',
  'once the run is queued',
  'before that is kept',
] as const;

const ENDS = [
  'a person stops it',
  'its searches are turned off',
  'it is deleted',
  'its station leaves the line',
] as const;

const KINDS = [
  'its server dies',
  'another server hears the news too',
  'queueing fails',
  ...ENDS,
] as const;

interface Incident {
  readonly kind: (typeof KINDS)[number];
  readonly point: (typeof POINTS)[number];
}

interface History {
  readonly wants: 'an agent run' | 'the candidates a person requested';
  // Each waits for the one before it, then for its point; one whose point never comes happens afterwards.
  readonly incidents: readonly Incident[];
  readonly news: 'at once' | 'late';
  readonly quickRunners: boolean;
}

const INCIDENTS: readonly Incident[] = KINDS.flatMap((kind) =>
  POINTS.filter(
    (point) =>
      kind !== 'queueing fails' ||
      point === 'before the run is queued' ||
      point === 'once the run is queued',
  ).map((point) => ({ kind, point })),
);

const isEnd = ({ kind }: Incident): boolean =>
  ENDS.some((each) => each === kind);

const histories: readonly History[] = (
  ['an agent run', 'the candidates a person requested'] as const
).flatMap((wants) => {
  // What was requested is taken in one step, once the search is read.
  const its = INCIDENTS.filter(
    ({ point }) =>
      wants === 'an agent run' || point === 'once the search is read',
  );

  return [
    [],
    ...its.map((each) => [each]),
    ...its.flatMap((first) => its.map((second) => [first, second])),
  ].flatMap((incidents) =>
    (incidents.some(isEnd)
      ? (['at once', 'late'] as const)
      : (['late'] as const)
    ).flatMap((news) =>
      [false, true].map((quickRunners) => ({
        wants,
        incidents,
        news,
        quickRunners,
      })),
    ),
  );
});

const UNQUEUED: readonly Incident['point'][] = [
  'once the search is read',
  'while its briefing is written',
];

// What of it goes before any news of the one end that comes between, and whether a run was queued at all.
const beforeTheNews = ({
  wants,
  incidents,
  news,
}: History): { readonly going: number; readonly queued?: number } | null => {
  const [end] = incidents;

  if (
    wants !== 'an agent run' ||
    incidents.length !== 1 ||
    !isEnd(end) ||
    news !== 'late'
  ) {
    return null;
  }
  if (end.kind !== 'its station leaves the line') {
    return { going: 0 };
  }

  // Once its station was looked up, the search learns only from the news that it is gone.
  return UNQUEUED.includes(end.point) ? { going: 0, queued: 0 } : null;
};

type Going = 'queued' | 'claimed' | 'cancelled' | 'stopped';

const isGoing = (each: Going): boolean =>
  each === 'queued' || each === 'claimed';

oracleProperty({
  id: 'search-agent-runs',
  law: {
    statement:
      'An iteration of a search has one agent run: when a server dies at any point, when two servers hear the news at once, or when queueing fails, the news that comes again goes on with the same run and never pays for another. Once the search ends, as a person stopped it, its searches were turned off, it was deleted or its station left the line, no agent run of it goes on, also one that was being queued then: the server that queued it cancels it itself, before any news. No run is queued for a station that is gone. The candidates that a person requested are each replayed once, however many servers take them.',
    authority:
      "dispatch-search-iteration.service.ts, at requested, which asks whether the run is 'stillWanted' once it is queued, and search-run-dispatch.service.ts, at alreadyQueued. search.aggregate.ts, at runToCancel: 'The agent run that the end of the search left going.' search-stops holds the same for a search that ended before anybody looked.",
    limits:
      'The first iteration of a search, with no reflection. A run that is refused, as its harness is unknown, is not here: search-rounds holds what comes of a failed one. That the lock of a search holds until its transaction ends, and that a run is ordered once, the same order again adding none and another one being refused, are assumed. The briefing is another one each time it is written. The runs of the replays are in replay-runs-queued-once.',
  },
  owns: [
    'src/contexts/replays/application/services/dispatch-search-iteration.service.ts#DispatchSearchIteration.requested',
    'src/contexts/replays/application/services/search-run-dispatch.service.ts#SearchRunDispatch.dispatchSearch',
    'src/contexts/replays/application/services/search-run-dispatch.service.ts#SearchRunDispatch.cancelSearchRun',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.requestsTaken',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.queueRun',
  ],
  histories,
  label: ({ wants, incidents, news, quickRunners }) =>
    [
      `wants ${wants}`,
      ...incidents.map(({ kind, point }) => `${kind} ${point}`),
      `news ${news}`,
      ...(quickRunners ? ['runners take runs at once'] : []),
    ].join('; '),
  model: (history) => {
    const over = history.incidents.some(isEnd);

    return {
      beforeTheNews: beforeTheNews(history),
      going: history.wants === 'an agent run' && !over ? 1 : 0,
      // Whether one that ended took them first is not a matter of this law.
      taken: history.wants === 'an agent run' ? 0 : over ? null : 1,
    };
  },
  driver: noting(async (history: History, observe) => {
    const { wants, news, quickRunners } = history;
    const begun =
      wants === 'an agent run'
        ? reproduced(patternSearch(PATTERN), agentRuns())
        : ended(
            aSearch({ requestedBy: 'user_1' }),
            SEED,
            'finished',
            agentRuns(),
          );

    begun.pullEvents();

    const { memory } = await stored(begun, []);
    const servers = new Servers();
    const left = [...history.incidents];
    const events: DomainEvent[] = [];
    const runs = new Map<
      string,
      {
        going: Going;
        readonly requester: ReplaysRequester;
        readonly order: string;
      }
    >();
    const taken = new Set<string>();
    const lines = new FakeLines();
    let stationLeft = false;
    let told = 0;
    let briefings = 0;
    // The server that holds the lock of the search; nothing comes between while one does.
    let locked = false;

    const found = (): Search | null =>
      memory.searches.get(SEARCH_ID.value) ?? null;
    const keep = (search: Search): void => {
      events.push(...search.pullEvents());
      if (search.isDeleted) {
        memory.searches.delete(search.id.value);
      } else {
        memory.searches.set(search.id.value, search);
        for (const each of search.proposals) {
          taken.add(`${each.candidateId.value} ${each.replay.replayId.value}`);
        }
      }
    };
    const at = async (point: Incident['point']): Promise<void> => {
      const [next] = left;

      if (left.length > 0 && next.point === point) {
        left.shift();
        await happens(next.kind);
      }
    };
    const runsPort = partial<RunsPort>({
      statuses: async (ids) =>
        ids.flatMap((id) => {
          const run = runs.get(id.value);

          return run
            ? [
                partial<Awaited<ReturnType<RunsPort['statuses']>>[number]>({
                  requester: run.requester,
                }),
              ]
            : [];
        }),
      enqueueSearch: async (order) => {
        const { run, requester } = order;
        const known = JSON.stringify(order);

        await at('before the run is queued');
        // As the runs do: the same order again adds none, and another one for the same run is refused.
        if ((runs.get(run.value)?.order ?? known) !== known) {
          throw new RunOrderConflictError(run.value);
        }
        if (!runs.has(run.value)) {
          runs.set(run.value, {
            going: quickRunners ? 'claimed' : 'queued',
            requester,
            order: known,
          });
        }
        await at('once the run is queued');

        return { outcome: 'enqueued' };
      },
      cancelIfQueued: async (id) => {
        const run = runs.get(id.value);

        switch (run?.going) {
          case undefined:
            return { outcome: 'unknown' };
          case 'queued':
            runs.set(id.value, { ...run, going: 'cancelled' });
            return { outcome: 'cancelled', started: false };
          case 'claimed':
            return { outcome: 'claimed' };
          case 'cancelled':
          case 'stopped':
            return { outcome: 'ended' };
        }
      },
      cancel: async (id) => {
        const run = runs.get(id.value);

        if (run && isGoing(run.going)) {
          runs.set(id.value, { ...run, going: 'stopped' });
        }

        return { known: run !== undefined };
      },
    });
    const searchRuns = new SearchRunDispatch(
      runsPort,
      partial<LinesPort>({
        searchedStation: async (line, station) =>
          stationLeft ? null : lines.searchedStation(line, station),
      }),
    );
    const clock = { now: () => NOW, sleep: async () => {} };
    const cancelling = new CancelSearch(
      { find: async (id) => (id.equals(SEARCH_ID) ? found() : null) },
      memory.replayRepository,
      searchRuns,
      { ofReplay: async () => {} },
      clock,
      { inTransaction: (work) => work() },
    );
    const heard = async (some: readonly DomainEvent[]): Promise<void> => {
      for (const event of some) {
        if (event instanceof SearchEnded) {
          await cancelling.ended(event);
        }
        if (event instanceof SearchDeleted) {
          await cancelling.cancelled(event.runToCancel, []);
        }
      }
    };
    const hearFresh = async (): Promise<void> => {
      const fresh = events.slice(told);

      told = events.length;
      // Its set tells it that the station is gone.
      const search = found();

      if (stationLeft && search?.isActive) {
        keep(search.stationLeft(NOW));
      }
      await heard([...fresh, ...events.slice(told)]);
      told = events.length;
    };
    const asked = () => {
      let holds = false;

      return servers.work(() =>
        new DispatchSearchIteration(
          partial<SearchRepository>({
            find: async (id) => {
              const search = id.equals(SEARCH_ID) ? found() : null;

              await at('once the search is read');

              return search;
            },
            locked: async (id) => {
              if (wants === 'an agent run') {
                await at('before that is kept');
              }
              if (locked) {
                throw new Error('The search is locked twice');
              }
              locked = true;
              holds = true;

              return id.equals(SEARCH_ID) ? found() : null;
            },
            save: async (search) => {
              if (!holds) {
                throw new Error('It is saved without its lock');
              }
              keep(search);
            },
          }),
          memory.candidateRepository,
          memory.replayRepository,
          partial<SetHealths>({}),
          partial<LinesPort>({
            station: async (line, station) =>
              stationLeft ? null : lines.station(line, station),
          }),
          searchRuns,
          partial<SearchLessonsPort>({
            forSearch: async () => {
              await at('while its briefing is written');
              briefings += 1;

              // The team learns meanwhile, so no two briefings are the same.
              return [
                {
                  cue: 'A test fails',
                  lesson: `Lesson ${briefings}`,
                  verdict: 'confirmed',
                  confidence: 'high',
                  notes: [],
                },
              ];
            },
          }),
          IDS,
          clock,
          {
            inTransaction: async (work) => {
              try {
                return await work();
              } finally {
                if (holds) {
                  locked = false;
                  holds = false;
                }
              }
            },
          },
        ).requested(SEARCH_ID),
      );
    };
    const ends = async (end: (search: Search) => Search): Promise<void> => {
      const search = found();

      if (search?.isActive) {
        keep(end(search));
      }
      if (news === 'at once') {
        await hearFresh();
      }
    };
    const happens = async (kind: Incident['kind']): Promise<void> => {
      switch (kind) {
        case 'its server dies':
          return servers.working ? servers.dies() : undefined;
        case 'another server hears the news too':
          return failing();
        case 'queueing fails':
          if (servers.working) {
            throw new Error('The store answered 503');
          }
          return undefined;
        case 'a person stops it':
          return ends((search) => search.stop(NOW, BY));
        case 'its searches are turned off':
          return ends((search) => search.turnOff(NOW));
        case 'it is deleted':
          return ends((search) => search.delete());
        case 'its station leaves the line':
          stationLeft = true;
          return news === 'at once' ? hearFresh() : undefined;
      }
    };
    // News that fails is told again later.
    const failing = async (): Promise<void> => {
      await asked().catch((error: unknown) => {
        if (
          !(error instanceof RunOrderConflictError) &&
          !String(error).includes('503')
        ) {
          throw error;
        }
      });
    };
    const goingNow = (): number =>
      [...runs.values()].filter(({ going }) => isGoing(going)).length;

    await failing();
    for (const each of left.splice(0)) {
      await happens(each.kind).catch(() => {});
    }

    const known = beforeTheNews(history);

    observe(
      'before the news',
      known && {
        going: goingNow(),
        ...(known.queued === undefined ? {} : { queued: runs.size }),
      },
    );
    await hearFresh();
    await failing();
    // Nothing comes between any more, so it is heard to its end.
    await asked();
    await hearFresh();
    await heard(events);
    observe('going', goingNow());
    observe('paid twice', Math.max(1, runs.size));
    observe('taken', taken.size);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no failure', seen(observations, 'error'), null) ??
    differs(
      'paid twice',
      'an iteration has one agent run',
      seen(observations, 'paid twice'),
      1,
    ) ??
    differs(
      'before the news',
      'its own server cancels the run it queued',
      seen(observations, 'before the news'),
      expected.beforeTheNews,
    ) ??
    differs(
      'going',
      'the run goes on while the search is wanted',
      seen(observations, 'going'),
      expected.going,
    ) ??
    (expected.taken === null
      ? pass
      : differs(
          'taken',
          'each requested candidate is replayed once',
          seen(observations, 'taken'),
          expected.taken,
        )) ??
    pass,
  calibrations: [
    {
      name: 'a second agent run',
      law: 'an iteration has one agent run',
      history: { enumerated: 0 },
      corrupt: saying('paid twice', 2),
    },
    {
      name: 'a run that is lost',
      law: 'the run goes on while the search is wanted',
      history: { enumerated: 0 },
      corrupt: saying('going', 0),
    },
  ],
});
