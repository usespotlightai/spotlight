// What becomes of a search and its replays as the judge of its team is taken away, set again, or replaced.
//
//   its replay is planned while no judge is set, then the judge is set  // → the replay starts
//   another judge is set while the search waits for new tasks           // → the search ends
//   the same after it finished undecided                                // → it gates no more
import {
  A_JUDGE,
  A_JUDGE_PROFILE,
  judgesReading,
} from '@replays/application/ports/judges.fake-spec';
import { CancelReplayRuns } from '@replays/application/services/cancel-replay-runs.service';
import { CancelSearch } from '@replays/application/services/cancel-search.service';
import {
  CLOCK,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { StartSearchReplays } from '@replays/application/services/start-search-replays.service';
import { StopReplaysOfChangedJudge } from '@replays/application/services/stop-replays-of-changed-judge.service';
import { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { SearchGateSettled } from '@replays/domain/events/search-gate-settled.event';
import { SearchReplaysPlanned } from '@replays/domain/events/search-replays-planned.event';
import { later, NOW } from '@replays/domain/replays.fake-spec';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import {
  type JudgeReading,
  TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import {
  agentRuns,
  candidateNamed,
  holdingOut,
  PATTERN,
  patternSearch,
  proposed,
  ranToItsEnd,
  replayNamed,
  reproduced,
  SEED,
  SET,
  stored,
  waitingForTasks,
} from './searches-in-memory';

const NEWS = [
  'the replay is planned',
  'the judge is taken away',
  'the same judge is set',
  'another judge is set',
] as const;

type News = (typeof NEWS)[number];

const GATE = { needed: 3, waitDays: 21 };

const NEW_TASKS = SET.entries.slice(0, 2).map((each, at) => ({
  taskId: TaskId.of(`task_new_${at}`),
  runId: each.runId,
  at: later(1 + at),
}));

const FIRST_ON_NEW = replayNamed('on new tasks');

const probing = (search: Search): Search =>
  search.gateTasksFound(NEW_TASKS).gateProbed(NEW_TASKS, FIRST_ON_NEW);

const FINISHED_UNDECIDED =
  'the live config on new tasks, after it finished undecided';

// What the search has yet to replay, with the search as it then is.
const REPLAYS: Readonly<
  Record<string, { readonly search: () => Search; readonly replay: ReplayId }>
> = {
  'the live config, first of all': {
    search: () => patternSearch(PATTERN),
    replay: SEED,
  },
  'a candidate': {
    search: () =>
      proposed(
        reproduced(patternSearch(PATTERN), agentRuns()),
        RunId.of('agent_run_1'),
        'fix',
      ),
    replay: replayNamed('fix'),
  },
  'a candidate on the held-out tasks': {
    search: () => holdingOut(PATTERN, GATE),
    replay: replayNamed('held out'),
  },
  'the live config on new tasks, while it waits for more': {
    search: () => probing(waitingForTasks(PATTERN, GATE)),
    replay: FIRST_ON_NEW,
  },
  [FINISHED_UNDECIDED]: {
    search: () =>
      probing(
        waitingForTasks(PATTERN, GATE)
          .gateTimedOut(new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000))
          .gateReopened(GATE, [candidateNamed('fix')], NOW),
      ),
    replay: FIRST_ON_NEW,
  },
};

interface History {
  readonly replays: string;
  readonly news: readonly News[];
  // Two listeners hear of a judge: one starts what was held, one stops what another judge judged.
  readonly startsFirst: boolean;
  // The word that the search ended, which cancels its replays, comes between the two, or after both.
  readonly endsBetween: boolean;
}

interface After {
  readonly search:
    | 'goes on'
    | 'ended for its judge'
    | 'finished, and gates no more';
  readonly replay: 'runs' | 'does not run';
  readonly starts: number;
}

const ANOTHER = TeamJudge.of({
  harness: 'claude-code',
  profile: 'careful',
  model: 'claude-sonnet-5-5',
  effort: 'high',
});

oracleProperty({
  id: 'search-judges',
  law: {
    statement:
      'A replay that a search planned starts once the team has a judge: at once, or when a judge is set again after it was taken away. It starts once, wherever the search is by then, also while it waits for new tasks or after it finished undecided, but never after the search was stopped. Taking the judge away stops nothing. When another judge is set than the one that judged the live config for the search, the search ends for that and its replays stop, also while it waits for new tasks. One that finished undecided stays finished, but gates no more for that reason. When nothing was judged for it yet, it goes on with the new one.',
    authority:
      "start-search-replays.service.ts: 'A replay held for want of a judge starts once the team's judge is set.' and 'Held judging holds the start rather than failing it: it starts once the team's judge is set again.' stop-replays-of-changed-judge.service.ts, at StopReplaysOfChangedJudge: 'a search whose seed it judged ends, or its gate, when it finished and gates again. Judging merely held, with no judge set, waits for the judge instead.' search.aggregate.ts, at judgeChanged: 'The team set another judge: what the seed was judged by no longer ranks anything, so the search stops.' At stoppedFor: 'One that finished and gates again stays finished: its gate closes and it declines, as a part of its replays proves nothing.'",
    limits:
      'One replay to come, and up to four pieces of news. That a look at the search starts a held replay too is in search-flow.spec.ts.',
  },
  owns: [
    'src/contexts/replays/application/services/start-search-replays.service.ts#StartSearchReplays.planned',
    'src/contexts/replays/application/services/start-search-replays.service.ts#StartSearchReplays.judgeChanged',
    'src/contexts/replays/application/services/stop-replays-of-changed-judge.service.ts#StopReplaysOfChangedJudge.judgeChanged',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.judgeChanged',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.plannedReplay',
  ],
  histories: Object.keys(REPLAYS).flatMap((replays) =>
    sequences(NEWS, 4).flatMap((news) =>
      [true, false].flatMap((startsFirst) =>
        [true, false].map((endsBetween): History => ({
          replays,
          news,
          startsFirst,
          endsBetween,
        })),
      ),
    ),
  ),
  label: ({ replays, news, startsFirst, endsBetween }) =>
    `${replays}: ${news.join('; ') || 'no news'}; ${startsFirst ? 'starts' : 'stops'} first; its end heard ${endsBetween ? 'between' : 'after'}`,
  model: ({ replays, news, startsFirst }): readonly After[] => {
    let judge: 'first' | 'another' | null = 'first';
    // Who judged the live config for it, and who judges the replay that runs.
    let scoredBy: 'first' | 'another' | null =
      replays === 'the live config, first of all' ? null : 'first';
    let count = 0;
    let runs = false;
    let over = false;

    const starts = (): void => {
      if (judge && !runs && !over) {
        runs = true;
        count += 1;
        scoredBy ??= judge;
      }
    };
    const stops = (): void => {
      if (judge && scoredBy && scoredBy !== judge) {
        over = true;
        runs = false;
      }
    };

    return news.map((each): After => {
      switch (each) {
        case 'the replay is planned':
          starts();
          break;
        case 'the judge is taken away':
          judge = null;
          break;
        case 'the same judge is set':
        case 'another judge is set':
          judge = each === 'another judge is set' ? 'another' : 'first';
          for (const act of startsFirst ? [starts, stops] : [stops, starts]) {
            act();
          }
          break;
      }

      return {
        search: !over
          ? 'goes on'
          : replays === FINISHED_UNDECIDED
            ? 'finished, and gates no more'
            : 'ended for its judge',
        replay: runs ? 'runs' : 'does not run',
        starts: count,
      };
    });
  },
  driver: noting(async (history: History, observe) => {
    const { replays, news, startsFirst, endsBetween } = history;
    const { search: begun, replay } = REPLAYS[replays];
    const kept = await stored(begun(), ['fix']);
    const { memory, search } = kept;
    let reading: JudgeReading = {
      status: 'set',
      judge: A_JUDGE,
      profile: A_JUDGE_PROFILE,
    };
    const judges = judgesReading(() => reading);
    let count = 0;
    const starting = new StartSearchReplays(
      memory.searchRepository,
      {
        ...memory.replayRepository,
        add: async (started) => {
          count += 1;
          await memory.replayRepository.add(started);
        },
      },
      memory.candidateRepository,
      memory.setRepository,
      memory.sides,
      CLOCK,
      TRANSACTION,
      judges,
    );
    const stopping = new StopReplaysOfChangedJudge(
      memory.replayRepository,
      memory.searchRepository,
      judges,
      TRANSACTION,
      CLOCK,
    );
    const cancelling = new CancelSearch(
      memory.searchRepository,
      memory.replayRepository,
      kept.suppliers.dispatch,
      new CancelReplayRuns(kept.suppliers.dispatch),
      CLOCK,
      TRANSACTION,
    );
    const endHeard = async (): Promise<void> => {
      for (const event of memory.events.splice(0)) {
        if (event instanceof SearchEnded) {
          await cancelling.ended(event);
        }
        if (event instanceof SearchGateSettled) {
          await cancelling.gateSettled(event);
        }
      }
    };
    const isSet = async (judge: TeamJudge): Promise<void> => {
      reading = { status: 'set', judge, profile: A_JUDGE_PROFILE };

      const listeners = [starting, stopping];

      for (const each of startsFirst ? listeners : listeners.reverse()) {
        await each.judgeChanged(search().teamId);
        if (endsBetween) {
          await endHeard();
        }
      }
    };
    const after: After[] = [];

    if (!replay.equals(SEED)) {
      ranToItsEnd(kept, SEED, null);
    }
    memory.events.splice(0);

    for (const each of news) {
      switch (each) {
        case 'the replay is planned':
          await starting.planned(
            new SearchReplaysPlanned(
              search().id,
              search().workspaceId,
              [replay],
              search().station.lineId,
            ),
          );
          break;
        case 'the judge is taken away':
          reading = { status: 'unset' };
          break;
        case 'the same judge is set':
          await isSet(A_JUDGE);
          break;
        case 'another judge is set':
          await isSet(ANOTHER);
          break;
      }
      await endHeard();

      after.push({
        search:
          search().stopReason === 'judge-changed'
            ? 'ended for its judge'
            : search().gateStoppedFor === 'judge-changed' &&
                search().current === 'finished'
              ? 'finished, and gates no more'
              : 'goes on',
        replay:
          memory.replays.get(replay.value)?.isDispatching === true
            ? 'runs'
            : 'does not run',
        starts: count,
      });
    }

    observe('after each', after);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after each',
      'it replays under one judge',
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
      name: 'nothing happens',
      law: 'it replays under one judge',
      history: { enumerated: 0 },
      corrupt: saying('after each', ['nothing']),
    },
  ],
});
