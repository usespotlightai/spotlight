// A replay of three tasks, two at a time, while servers die, look at once or fail to queue, and people end it.
//
//   its server dies once a run is queued       // → the next server confirms that run, and queues no other
//   two servers look at once                   // → one of them reserves the runs, the other starts over
//   a person stops it while a run is queued    // → that run is cancelled, whoever hears of the stop first
import { MAX_QUEUE_ATTEMPTS } from '@replays/domain/entities/replay-entry.entity';
import {
  aReplay,
  BY,
  candidateOf,
  NOW,
} from '@replays/domain/replays.fake-spec';
import { Money } from '@replays/domain/value-objects/money.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  type Going,
  RUN_POINTS,
  SharedReplayRuns,
  TURN_POINTS,
  type TurnPoint,
} from './replay-runs-in-memory';

const TASKS = ['original_0', 'original_1', 'original_2'] as const;

const AT_ONCE = 2;

const ENDS = [
  'a person stops it',
  'it is deleted',
  'it spends its ceiling',
] as const;

const KINDS = [
  'its server dies',
  'another server looks too',
  'queueing fails',
  ...ENDS,
] as const;

interface Incident {
  readonly kind: (typeof KINDS)[number];
  readonly point: TurnPoint;
  // The past run whose run is at that point, or null for a point of the whole turn.
  readonly original: string | null;
}

interface History {
  // Each waits for the one before it, then for its point; one whose point never comes happens after the turn.
  readonly incidents: readonly Incident[];
  readonly news: 'at once' | 'late';
  readonly quickRunners: boolean;
  // Queueing the run of the first task fails this often, before or after it was stored.
  readonly failures: number;
  readonly stored: boolean;
}

const PLACES = [
  ...TURN_POINTS.map((point) => ({ point, original: null })),
  ...RUN_POINTS.flatMap((point) =>
    TASKS.slice(0, AT_ONCE).map((original) => ({ point, original })),
  ),
];

const INCIDENTS: readonly Incident[] = KINDS.flatMap((kind) =>
  PLACES.filter(
    ({ point }) =>
      kind !== 'queueing fails' ||
      point === 'before it is queued' ||
      point === 'once it is queued',
  ).map((place) => ({ kind, ...place })),
);

const isEnd = ({ kind }: Incident): boolean =>
  ENDS.some((each) => each === kind);

const isGoing = (each: Going): boolean =>
  each === 'queued' || each === 'claimed';

const calm = { news: 'at once', quickRunners: false } as const;

const histories: readonly History[] = [
  ...[
    [],
    ...INCIDENTS.map((each) => [each]),
    ...INCIDENTS.flatMap((first) => INCIDENTS.map((second) => [first, second])),
  ].flatMap((incidents) =>
    (incidents.some(isEnd)
      ? (['at once', 'late'] as const)
      : (['late'] as const)
    ).flatMap((news) =>
      // A run that a runner has finishes at the ceiling, which search-stops holds.
      (incidents.some(({ kind }) => kind === 'it spends its ceiling')
        ? [false]
        : [false, true]
      ).map((quickRunners) => ({
        incidents,
        news,
        quickRunners,
        failures: 0,
        stored: false,
      })),
    ),
  ),
  ...Array.from(
    { length: MAX_QUEUE_ATTEMPTS + 3 },
    (_, failures) => failures,
  ).flatMap((failures) =>
    [false, true].map((stored) => ({
      incidents: [],
      ...calm,
      failures,
      stored,
    })),
  ),
];

const NEVER = new Promise<never>(() => {});

// The servers that look, the innermost last: each may die, and then its turn never goes on.
const servers = (shared: SharedReplayRuns) => {
  const dying: (() => void)[] = [];

  return {
    look: async (): Promise<void> => {
      const died = new Promise<void>((resolve) => {
        dying.push(resolve);
      });

      await Promise.race([shared.turn(), died]);
      dying.pop();
    },
    dies: (): Promise<never> => {
      dying[dying.length - 1]?.();

      return NEVER;
    },
    looking: () => dying.length > 0,
  };
};

const givenUp = ({ failures, stored }: History): boolean =>
  failures >= MAX_QUEUE_ATTEMPTS && !stored;

const DECIDED = RUN_POINTS.slice(RUN_POINTS.indexOf('once it is decided'));

// What goes once the turn is over and before any news is heard, where all that comes between is one end.
const beforeTheNews = ({
  incidents,
  news,
}: History): {
  readonly going: readonly string[];
  readonly paid: number | null;
} | null => {
  const [end] = incidents;

  if (
    incidents.length !== 1 ||
    !isEnd(end) ||
    news !== 'late' ||
    // A replay deleted once its run was decided leaves that run to the news.
    (end.kind === 'it is deleted' && DECIDED.some((each) => each === end.point))
  ) {
    return null;
  }

  return end.original === null
    ? { going: [], paid: 0 }
    : {
        going: TASKS.filter((each) => each < (end.original ?? '')),
        paid: null,
      };
};

oracleProperty({
  id: 'replay-runs-queued-once',
  law: {
    statement:
      'Each task of a replay is run once: when a server dies at any point between reserving a run and confirming it, when two servers look at once, or when queueing fails, the next look goes on with the same run and never pays for another. No more than two of its runs go at once. A task whose run could not be queued ten times is given up, but only when no run of it exists; one that exists is kept. Once a person stops the replay, or it is deleted, or it spends its ceiling, none of its queued runs goes on, also one that was being queued at that moment, whenever the news is heard, and no task of it is run any more. The run that was in doubt then is stopped by its own server, before any news, unless the replay was deleted once the run was decided; one reserved but not looked at yet is never queued, nor is one whose cancellation was heard first. A run never loses its trial while it goes. When its two runs ended, the third task is run, once.',
    authority:
      "replay-run-dispatch.service.ts, where a decision per run is kept, and dispatch-replay-runs.service.ts; replay-reactions.spec.ts: 'requests Work to cancel a run reserved for a replay stopped before it was queued', 'gives up on a run Work failed to queue 10 times only once Work says it never queued it, and keeps one it queued', 'cancels a run it queued for a replay stopped meanwhile'. replay-dispatch.ts, at REPLAY_RUNS_AT_ONCE: 'The fewest replay runs a team's replays outside a search take at once, and all they take when the workspace's runner capacity is unknown.'",
    limits:
      'One replay outside a search, no hosts, and up to two incidents. That a second order of a known run adds none is assumed of the runs, and that a write over a changed replay or a taken slot is refused is assumed of the database. A run that a runner has when the ceiling is reached is left out: search-stops holds that one. What ends a run of its own is not here.',
  },
  owns: [
    'src/contexts/replays/application/services/dispatch-replay-runs.service.ts#DispatchReplayRuns.processDue',
    'src/contexts/replays/application/services/replay-run-dispatch.service.ts#ReplayRunDispatch.dispatch',
    'src/contexts/replays/application/services/replay-run-dispatch.service.ts#ReplayRunDispatch.cancel',
    'src/contexts/replays/application/services/cancel-replay-runs.service.ts#CancelReplayRuns.stopped',
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.exhaust',
  ],
  histories,
  label: ({ incidents, news, quickRunners, failures, stored }) =>
    [
      ...incidents.map(
        ({ kind, point, original }) =>
          `${kind} ${point}${original === null ? '' : ` (${original})`}`,
      ),
      ...(failures > 0
        ? [
            `queueing fails ${failures} times, ${stored ? 'once' : 'before'} it is stored`,
          ]
        : []),
      `news ${news}`,
      ...(quickRunners ? ['runners take runs at once'] : []),
    ].join('; '),
  model: (history) => {
    const over = history.incidents.some(isEnd);
    const lost = givenUp(history);

    return {
      beforeTheNews: beforeTheNews(history),
      going: over ? [] : lost ? TASKS.slice(1) : TASKS.slice(0, AT_ONCE),
      after: over ? [] : lost ? [] : TASKS.slice(AT_ONCE),
    };
  },
  driver: noting(async (history: History, observe) => {
    const { news, quickRunners, stored } = history;
    const candidate = candidateOf('searched');
    const replay = aReplay({ count: TASKS.length, candidate });
    const id = replay.id.value;
    const shared = new SharedReplayRuns([replay], candidate);
    const { look, dies, looking } = servers(shared);
    const left = [...history.incidents];
    let failures = history.failures;
    let told = 0;

    shared.quickRunners = quickRunners;

    const heard = async (): Promise<void> => {
      const fresh = shared.events.slice(told);

      told = shared.events.length;
      await shared.heard(fresh);
    };
    const ends = async (change: Parameters<typeof shared.change>[1]) => {
      shared.change(id, change);
      if (news === 'at once') {
        await heard();
      }
    };
    const happens = async (kind: Incident['kind']): Promise<void> => {
      switch (kind) {
        case 'its server dies':
          return looking() ? dies() : undefined;
        case 'another server looks too':
          return look();
        case 'queueing fails':
          if (looking()) {
            throw new Error('The store answered 503');
          }
          return undefined;
        case 'a person stops it':
          return ends((each) =>
            each.isInProgress && !each.wasStopped
              ? each.stop(NOW, BY, 'requested')
              : each,
          );
        case 'it is deleted':
          return ends((each) => each.delete());
        case 'it spends its ceiling':
          return ends((each) =>
            each.spentSoFarAt(each.ceiling, Money.of(1, 'USD'), NOW),
          );
      }
    };

    shared.between = async (point, original) => {
      const [next] = left;

      if (
        left.length > 0 &&
        next.point === point &&
        next.original === original
      ) {
        left.shift();
        await happens(next.kind);
      }
      if (
        failures > 0 &&
        original === TASKS[0] &&
        point === (stored ? 'once it is queued' : 'before it is queued')
      ) {
        failures -= 1;
        throw new Error('The store answered 503');
      }
    };

    await look();
    for (const each of left.splice(0)) {
      await happens(each.kind);
    }

    const known = beforeTheNews(history);

    observe(
      'before the news',
      known && {
        going: TASKS.filter((task) => shared.runsOf(task).some(isGoing)),
        paid: known.paid === null ? null : shared.runs.size,
      },
    );
    await heard();
    // As often as queueing fails, and twice more.
    for (let turn = 0; turn < history.failures + 2; turn += 1) {
      await look();
    }
    await shared.heard(shared.events);

    const goingNow = (): readonly string[] =>
      TASKS.filter((task) => shared.runsOf(task).some(isGoing));
    const going = goingNow();

    observe('going', going);
    observe('unconfirmed', shared.found(id)?.unconfirmed.length ?? 0);

    for (const run of shared.live) {
      shared.ends(run, 1);
    }
    await look();
    await look();
    observe('after', goingNow());
    observe(
      'run twice',
      TASKS.filter((task) => shared.runsOf(task).length > 1),
    );
    observe('most at once', Math.max(AT_ONCE, shared.mostAtOnce));
    observe('queued after all', shared.queuedAfterAll);
    observe('lost their trial', shared.lostTheirTrial);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no failure', seen(observations, 'error'), null) ??
    differs(
      'run twice',
      'each task is run once',
      seen(observations, 'run twice'),
      [],
    ) ??
    differs(
      'most at once',
      'two runs at once',
      seen(observations, 'most at once'),
      AT_ONCE,
    ) ??
    differs(
      'queued after all',
      'no run is queued once its cancellation is heard',
      seen(observations, 'queued after all'),
      [],
    ) ??
    differs(
      'before the news',
      'a run in doubt stops without the news',
      seen(observations, 'before the news'),
      expected.beforeTheNews,
    ) ??
    differs(
      'going',
      'the runs that go on',
      seen(observations, 'going'),
      expected.going,
    ) ??
    differs(
      'unconfirmed',
      'no run is left in doubt',
      seen(observations, 'unconfirmed'),
      0,
    ) ??
    differs(
      'after',
      'the task that waited',
      seen(observations, 'after'),
      expected.after,
    ) ??
    differs(
      'lost their trial',
      'a run keeps its trial',
      seen(observations, 'lost their trial'),
      [],
    ) ??
    pass,
  calibrations: [
    {
      name: 'a task run twice after a lost server',
      law: 'each task is run once',
      history: { enumerated: 0 },
      corrupt: saying('run twice', ['original_0']),
    },
    {
      name: 'a run that goes on after its replay was stopped',
      law: 'the runs that go on',
      history: { enumerated: 0 },
      corrupt: saying('going', TASKS),
    },
  ],
});
