import type { InsightsPort } from '@replays/application/ports/insights.port';
import type { PatternSignalsPort } from '@replays/application/ports/pattern-signals.port';
import type {
  PickableRun,
  TrialableRunsPort,
} from '@replays/application/ports/trialable-runs.port';
// A search that found a fix waits for new tasks of the pattern to prove it on: until when, and on which it then replays.
//
//   two tasks come, the live config shows the pattern on every run of them  // → those two are enough
//   its wait runs out while the runs of the first two are yet to be read    // → it reads them before it gives up
import type { AcceptedChanges } from '@replays/application/services/accepted-changes.service';
import { CollectGateTasks } from '@replays/application/services/collect-gate-tasks.service';
import type { RefreshReplaySets } from '@replays/application/services/refresh-replay-sets.service';
import {
  IDS,
  QUIET,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { SignalledReplays } from '@replays/application/services/signalled-replays.service';
import {
  aSet,
  later,
  NOW,
  replayedAs,
  replayFor,
} from '@replays/domain/replays.fake-spec';
import type { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import {
  agentRuns,
  ended,
  PATTERN,
  SET,
  stored,
  waitingForTasks,
} from './searches-in-memory';

const DAY_MS = 24 * 60 * 60 * 1000;

const NEEDED = 3;
// Of three tasks, the first two could decide.
const FIRST = 2;
const WAIT_DAYS = 21;

const NEWS = [
  'the pattern shows on a new task',
  'the first replays end, all showing it',
  'the first replays end, one of them clean',
  'its 21 days pass',
  'the runs cannot be read, or can again',
] as const;

type News = (typeof NEWS)[number];

type Seen =
  | { readonly state: 'waits'; readonly found: number; readonly needed: number }
  | { readonly state: 'replays'; readonly on: number }
  | { readonly state: 'gave up' };

// The tasks of the set of ten were searched, and those after are new.
const WITH_NEW_TASKS = aSet(SET.entries.length + 5);

oracleProperty({
  id: 'search-gate-waits',
  law: {
    statement:
      'A search with a fix to prove waits for three new tasks that show its pattern, for 21 days at most. Once two came, it replays the live config on them. When every one of those runs shows the pattern, two tasks are enough. Once it has enough, it replays the fix on as many as it needs, also after the 21 days. When the 21 days pass with too few it gives up, but not while those first replays run or their runs are yet to be read, as they may tell that two are enough. While runs cannot be read it takes in no new task, and gives up only when nothing it already has could still tell.',
    authority:
      "search-gate.vo.ts, at SearchGate: 'the search waits for `needed` new live tasks the pattern shows on, at most `waitDays`, then replays the seed and the candidates on them.' At probing: 'Its probe still runs: the wait ends only once it is known how many tasks it needs.' collect-gate-tasks.service.ts: 'A probe that ended by the deadline is read first: it may need no more tasks.' search.aggregate.spec.ts: 'waits on past its time once it has enough tasks, for its station to be free, and replays only as many as it needs'.",
    limits:
      'One fix, on a line that wants three tasks, up to five pieces of news, and a look after each. The station is free, and each task that comes can be replayed.',
  },
  owns: [
    'src/contexts/replays/domain/value-objects/search-gate.vo.ts#SearchGate.timedOut',
    'src/contexts/replays/domain/value-objects/search-gate.vo.ts#SearchGate.probeRead',
    'src/contexts/replays/domain/value-objects/search-gate.vo.ts#SearchGate.found',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.gateProbeTasks',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.gatedOn',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.gateTimedOut',
    'src/contexts/replays/application/services/collect-gate-tasks.service.ts#CollectGateTasks.lookNow',
  ],
  histories: sequences(NEWS, 5),
  label: (news) => news.join('; ') || 'no news',
  model: (news): readonly Seen[] => {
    let came = 0;
    let found = 0;
    let needed = NEEDED;
    let days = 0;
    let readable = true;
    let first: 'to come' | 'run' | 'all show it' | 'one is clean' | 'read' =
      'to come';
    let over: Seen | null = null;

    return news.map((each): Seen => {
      if (over) {
        return over;
      }

      switch (each) {
        case 'the pattern shows on a new task':
          came += 1;
          break;
        case 'the first replays end, all showing it':
          first = first === 'run' ? 'all show it' : first;
          break;
        case 'the first replays end, one of them clean':
          first = first === 'run' ? 'one is clean' : first;
          break;
        case 'its 21 days pass':
          days += WAIT_DAYS;
          break;
        case 'the runs cannot be read, or can again':
          readable = !readable;
          break;
      }

      if (readable && (first === 'all show it' || first === 'one is clean')) {
        needed = first === 'all show it' ? FIRST : NEEDED;
        first = 'read';
      }

      const mayStillTell = first !== 'to come' && first !== 'read';

      if (days >= WAIT_DAYS && found < needed && !mayStillTell) {
        over = { state: 'gave up' };

        return over;
      }
      if (readable) {
        found = came;
      }
      if (found >= needed) {
        over = { state: 'replays', on: needed };

        return over;
      }
      if (found === FIRST && first === 'to come') {
        first = 'run';
      }

      return { state: 'waits', found, needed };
    });
  },
  driver: noting(async (news: readonly News[], observe) => {
    const kept = await stored(
      waitingForTasks(PATTERN, { needed: NEEDED, waitDays: WAIT_DAYS }),
      ['fix'],
    );
    const { memory, search } = kept;
    const came: PickableRun[] = [];
    const clean = new Set<string>();
    let days = 0;
    let readable = true;

    memory.sets.set(SET.id.value, WITH_NEW_TASKS);

    const signals: PatternSignalsPort = {
      scored: async ({ runs }) => {
        if (!readable) {
          throw new Error('The journals cannot be read');
        }

        return new Map(
          runs.map(({ runId }) => [
            runId,
            clean.has(runId) ? ('clear' as const) : ('shown' as const),
          ]),
        );
      },
    };
    const collecting = new CollectGateTasks(
      memory.searchRepository,
      memory.setRepository,
      memory.replayRepository,
      new SignalledReplays(signals, QUIET),
      partial<TrialableRunsPort>({
        recentAt: async () => [...came].reverse(),
      }),
      partial<AcceptedChanges>({
        referencesOf: async (runs: readonly RunId[]) =>
          new Map(
            runs.map((each) => [each.value, partial<AcceptedReference>({})]),
          ),
      }),
      partial<InsightsPort>({
        runNumbersOf: async (runs: readonly RunId[]) =>
          new Map(runs.map((each) => [each.value, 1])),
      }),
      signals,
      partial<RefreshReplaySets>({ refreshBefore: async () => false }),
      IDS,
      {
        now: () => new Date(NOW.getTime() + days * DAY_MS + 1_000),
        sleep: async () => {},
      },
      TRANSACTION,
      QUIET,
    );
    const firstEnds = async (oneClean: boolean): Promise<void> => {
      const probe = search().gate?.probe;

      if (!probe || probe.replay.hasEnded || !search().waitsForGateTasks) {
        return;
      }

      const id = probe.replay.replayId;
      let next = 0;

      memory.replays.set(
        id.value,
        replayedAs(
          replayFor(
            WITH_NEW_TASKS,
            id.value,
            search().seed.candidateId.value,
            probe.tasks.map((each) => each.runId),
            false,
            2,
          ),
          () => 'completed',
          1,
          'USD',
          undefined,
          () => {
            next += 1;

            return RunId.of(`first/${next}`);
          },
        ),
      );
      if (oneClean) {
        clean.add('first/3');
      }
      await memory.searchRepository.save(
        ended(search(), id, 'finished', agentRuns()),
      );
    };
    const after: Seen[] = [];

    for (const each of news) {
      switch (each) {
        case 'the pattern shows on a new task': {
          const entry =
            WITH_NEW_TASKS.entries[SET.entries.length + came.length];

          came.push(
            partial<PickableRun>({
              runId: entry.runId,
              taskId: entry.taskId,
              stationId: SET.station.stationId,
              unreplayableReason: null,
              endedAt: later(1 + came.length),
            }),
          );
          break;
        }
        case 'the first replays end, all showing it':
          await firstEnds(false);
          break;
        case 'the first replays end, one of them clean':
          await firstEnds(true);
          break;
        case 'its 21 days pass':
          days += WAIT_DAYS;
          break;
        case 'the runs cannot be read, or can again':
          readable = !readable;
          break;
      }
      await collecting.lookNow();

      const { gate, current } = search();

      after.push(
        gate?.hasReplayed
          ? { state: 'replays', on: gate.tasks.length }
          : current === 'waiting' && gate
            ? { state: 'waits', found: gate.tasks.length, needed: gate.needed }
            : { state: 'gave up' },
      );
    }

    observe('after each', after);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after each',
      'it waits while enough tasks may still come',
      seen(observations, 'after each'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it gives up at once',
      law: 'it waits while enough tasks may still come',
      history: { enumerated: 0 },
      corrupt: saying('after each', [{ state: 'gave up' }]),
    },
  ],
});
