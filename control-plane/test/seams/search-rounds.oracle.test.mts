// The rounds of a search for a better config: when one is over, and when the search looks into why it stalled.
//
//   the agent ends, "one" finishes, its spend is known  // → "two" still replays, so the round goes on
//   nothing, nothing, with two rounds left              // → it looks into why
import { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { SearchEndedError } from '@replays/domain/exceptions/search-ended.error';
import { SearchTakesNoRequestsError } from '@replays/domain/exceptions/search-takes-no-requests.error';
import { aBudget, aSearch, BY, later } from '@replays/domain/replays.fake-spec';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { ReflectedTask } from '@replays/domain/value-objects/reflected-task.vo';
import type { ReplayEndState } from '@replays/domain/value-objects/replay-state';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { SearchRequest } from '@replays/domain/value-objects/search-request.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen, sequences } from './histories';
import {
  agentRuns,
  candidateNamed,
  ended,
  proposed,
  replayNamed,
  SEED,
} from './searches-in-memory';

const NO_SPEND = ModelSpent.of([], 0);

const searchOf = (rounds: number, runIds: () => RunId): Search =>
  ended(
    aSearch({ budget: aBudget({ iterations: rounds, ceiling: 1_000 }) }),
    SEED,
    'finished',
    runIds,
  );

// ---- 1. One round ----

const NEWS = [
  'the agent run ends',
  'its spend is known',
  'one ends',
  'one is said to have been stopped, at more spend',
  'two ends',
  'a person stops the search',
] as const;

type News = (typeof NEWS)[number];

const ENDS = ['finished', 'stopped', 'ceiling-reached'] as const;

interface Round {
  readonly news: readonly News[];
  readonly one: (typeof ENDS)[number];
  readonly two: (typeof ENDS)[number];
  readonly rounds: 1 | 2 | 3;
  // Before any news, a person asks the agent for a change, and then another adds a candidate.
  readonly asked: boolean;
}

interface After {
  readonly state: string;
  readonly rounds: number;
  readonly next: string | null;
  readonly because: string | null;
  readonly one: string | null;
  readonly oneSpent: number | null;
  readonly two: string | null;
  // What it told others to stop as it ended: its agent run, and its replays.
  readonly stopping: readonly string[] | null;
}

const askNamed = (search: Search, name: string): SearchAsk =>
  SearchAsk.of({
    id: candidateNamed(`ask ${name}`),
    name: CandidateName.searched(name),
    hypothesis: Hypothesis.of('The agents keep skipping the CHANGELOG.'),
    requestedBy: UserId.of('user_1'),
    from: search.askIteration,
  });

// The search with what a person wants of it, and whether it took that.
const wanted = (
  search: Search,
  want: () => Search,
): { readonly search: Search; readonly taken: boolean } => {
  try {
    return { search: want(), taken: true };
  } catch (error) {
    if (error instanceof SearchTakesNoRequestsError) {
      return { search, taken: false };
    }
    throw error;
  }
};

const asking = (search: Search, name: string) =>
  wanted(search, () => search.ask(askNamed(search, name)));

const adding = (search: Search, name: string) =>
  wanted(search, () =>
    search.request(
      SearchRequest.of({
        candidateId: candidateNamed(name),
        name: CandidateName.searched(name),
        requestedBy: UserId.of('user_1'),
      }),
    ),
  );

const FIRST_RUN = RunId.of('agent_run_1');

const heard = (
  search: Search,
  news: News,
  { one, two }: Round,
  runIds: () => RunId,
): Search => {
  switch (news) {
    case 'the agent run ends':
      return search.recordRunEnd(
        FIRST_RUN,
        { failed: false, started: true },
        later(1),
        runIds,
      );
    case 'its spend is known':
      return search.recordAgentSpend(FIRST_RUN, NO_SPEND, later(1), runIds);
    case 'one ends':
      return ended(search, replayNamed('one'), one, runIds, true);
    case 'one is said to have been stopped, at more spend':
      return ended(search, replayNamed('one'), 'stopped', runIds, false, 3);
    case 'two ends':
      return ended(search, replayNamed('two'), two, runIds, true);
    case 'a person stops the search':
      try {
        return search.stop(later(1), BY);
      } catch (error) {
        if (error instanceof SearchEndedError) {
          return search;
        }
        throw error;
      }
  }
};

oracleProperty({
  id: 'search-rounds',
  law: {
    statement:
      'A round of a search is over once its agent run ended, what that run spent is known, and the replay of every candidate it proposed ended, in whatever order the word of these comes. Then the next round is asked for, once: of the agent, or for the candidates that people added. An ask to the agent that waits gets a round, so a candidate that would take the last one from it is refused. After the last round the search holds out what it found, when a replay finished, and else it is finished. The first word of how a replay ended stands, and later word only adds what more it spent. A person can stop the search until it has finished. That stops its agent run and the replays that still go on, and later word of them starts nothing.',
    authority:
      "search.aggregate.spec.ts: 'closes an iteration only once its run and every replay it proposed ended, then wants the next', 'closes an iteration only once its agent’s spend is known, however late it comes', 'takes word of a replay’s end once', 'takes what a replay spent after it ended, only ever more, and adds it to the spend of the next iteration', 'holds out its candidates once its iterations are spent', 'finishes without holding out when no candidate’s replay finished', 'refuses a request that would take the last iteration from it' and 'takes a request that leaves it an iteration, and others into the same one'.",
    limits:
      'One round of two candidates, proposed before any other news, of a search for success with money to spare. An ask and a candidate come only together, the ask first, before the other news. The word of what the agent spent may come before that of its end.',
  },
  owns: [
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.recordRunEnd',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.recordAgentSpend',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.recordReplayEndState',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.stop',
    'src/contexts/replays/domain/value-objects/search-iteration.vo.ts#SearchIteration.isClosed',
    'src/contexts/replays/domain/value-objects/search-replay.vo.ts#SearchReplay.endedAs',
    'src/contexts/replays/domain/value-objects/search-replay.vo.ts#SearchReplay.spentAs',
  ],
  // Whole orders: the check looks after each piece of news.
  histories: orders(NEWS)
    .filter((each) => each.length === NEWS.length)
    .flatMap((news) =>
      ENDS.flatMap((one) =>
        ENDS.flatMap((two) =>
          [
            { rounds: 1 as const, asked: false },
            { rounds: 3 as const, asked: false },
            // How one ended says nothing of what is replayed next.
            ...(one === 'finished'
              ? [
                  { rounds: 2 as const, asked: true },
                  { rounds: 3 as const, asked: true },
                ]
              : []),
          ].map((each): Round => ({ news, one, two, ...each })),
        ),
      ),
    ),
  label: ({ news, one, two, rounds, asked }) =>
    `${rounds} round(s)${asked ? ', an ask and a candidate wait' : ''}; one ${one}, two ${two}; ${news.join(', ')}`,
  model: ({ news, one, two, rounds, asked }): readonly After[] => {
    // The candidate is taken only when it leaves the ask a round.
    const next = asked && rounds > 2 ? 'request' : 'propose';
    const known = new Set<News>();
    let now: After = {
      state: 'searching',
      rounds: 1,
      next: null,
      because: null,
      one: null,
      oneSpent: null,
      two: null,
      stopping: null,
    };

    return news.map((each) => {
      known.add(each);
      if (
        each === 'one ends' ||
        each === 'one is said to have been stopped, at more spend'
      ) {
        const [end, spent] = each === 'one ends' ? [one, 1] : ['stopped', 3];

        now = {
          ...now,
          one: now.one ?? end,
          oneSpent: Math.max(now.oneSpent ?? 0, spent),
        };
      }
      if (each === 'two ends') {
        now = { ...now, two };
      }

      if (
        each === 'a person stops the search' &&
        now.state !== 'finished' &&
        now.state !== 'stopped'
      ) {
        now = {
          ...now,
          state: 'stopped',
          because: 'requested',
          stopping: [
            // The run of the next round, or its own while that goes on.
            ...(now.rounds === 2
              ? now.next === 'propose'
                ? ['agent_run_2']
                : []
              : known.has('the agent run ends')
                ? []
                : ['agent_run_1']),
            ...(now.one === null ? ['replay_one'] : []),
            ...(now.two === null ? ['replay_two'] : []),
          ],
        };
      }

      const over =
        known.has('the agent run ends') &&
        known.has('its spend is known') &&
        now.one !== null &&
        now.two !== null;

      if (over && now.state === 'searching' && now.rounds === 1) {
        const found = now.one === 'finished' || now.two === 'finished';

        now =
          rounds > 1
            ? { ...now, rounds: 2, next }
            : {
                ...now,
                state: found ? 'holding-out' : 'finished',
                because: 'iterations-spent',
                stopping: found ? null : [],
              };
      }

      return now;
    });
  },
  driver: noting((round: Round, observe) => {
    const runIds = agentRuns();
    let stopping: readonly string[] | null = null;
    let search = ['one', 'two'].reduce(
      (built, name) => proposed(built, FIRST_RUN, name),
      searchOf(round.rounds, runIds),
    );

    if (round.asked) {
      search = adding(asking(search, 'asked').search, 'added').search;
    }

    search.pullEvents();
    observe(
      'after each',
      round.news.map((news): After => {
        search = heard(search, news, round, runIds);

        for (const event of search.pullEvents()) {
          if (event instanceof SearchEnded) {
            stopping = [
              ...(event.runToCancel ? [event.runToCancel.value] : []),
              ...event.stopping.map((each) => each.value),
            ];
          }
        }

        const [one, two] = search.proposals.map((each) => each.replay);

        return {
          state: search.current,
          rounds: search.iterations.length,
          next: search.iterations[1]?.kind ?? null,
          because: search.stopReason,
          one: one.end,
          oneSpent: one.spent?.amount ?? null,
          two: two.end,
          stopping,
        };
      }),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after each',
      'the round goes on until all of it ended',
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
      name: 'nothing is heard',
      law: 'the round goes on until all of it ended',
      history: { enumerated: 0 },
      corrupt: saying('after each', []),
    },
  ],
});

// ---- 2. Many rounds ----

const CAME_TO = [
  'something better',
  'nothing',
  'nothing, and a person adds a candidate meanwhile',
] as const;

const ASKED = 'nothing, and a person asks for a change meanwhile';
const BOTH =
  'nothing, and a person asks for a change and then adds a candidate';

type CameTo = (typeof CAME_TO)[number] | typeof ASKED | typeof BOTH;

const asks = (each: CameTo): boolean => each === ASKED || each === BOTH;

const adds = (each: CameTo): boolean =>
  each === BOTH || each === 'nothing, and a person adds a candidate meanwhile';

const LOOKS = [
  'a cause the config can fix',
  'another cause',
  'no failing task',
  'its run never started',
] as const;

type Look = (typeof LOOKS)[number];

interface Rounds {
  readonly budget: number;
  readonly cameTo: readonly CameTo[];
  readonly look: Look;
}

type RoundKind = 'propose' | 'request' | 'reflect';

const reflected = (
  search: Search,
  run: RunId,
  look: Look,
  runIds: () => RunId,
): Search => {
  const entry = search.split.searched[0];
  const task = ReflectedTask.of({
    taskId: entry.taskId,
    originalRunId: entry.runId,
    replayRunId: RunId.of('replayed'),
  });
  const looking = search.reflectingOn(
    run,
    search.seed.candidateId,
    look === 'no failing task' ? [] : [task],
    later(1),
    runIds,
  );

  if (look === 'no failing task') {
    return looking;
  }
  if (look === 'its run never started') {
    return looking.recordRunEnd(
      run,
      { failed: true, started: false },
      later(1),
      runIds,
    );
  }

  return looking
    .recordCause(
      run,
      {
        taskId: entry.taskId,
        cause: look === 'another cause' ? 'task' : 'config',
        evidence: 'The run says so.',
        suggestion: 'Say it in the prompt.',
      },
      later(1),
    )
    .recordRunEnd(run, { failed: false, started: true }, later(1), runIds)
    .recordAgentSpend(run, NO_SPEND, later(1), runIds);
};

oracleProperty({
  id: 'search-stalls',
  law: {
    statement:
      'A search goes on round by round while it has rounds left. A round came to nothing when none of its candidates improved. After two such rounds in a row the search looks into why, as a round of its own, when that leaves one more; else it ends as stalled. It goes on after that look only when it found a cause that the config can fix, and it must stall afresh before it looks again. A candidate that a person added meanwhile is replayed in the next round, before any of that, and then an ask that waits gets a round of the agent, which all that wait share. A candidate that would take the last round from an ask that waits is refused. Once its rounds are spent it ends for that, whatever they came to, and it then takes no candidate and no ask more.',
    authority:
      "search.aggregate.spec.ts: 'looks into why it stalled, as an iteration of its own, once two in a row came to nothing and a reflection and one more iteration are left', 'replays a waiting requested candidate before it ends stalled', 'gives it that iteration before the search ends stalled, or looks into why', 'refuses a request that would take the last iteration from it', 'ends stalled without looking into why when only one iteration is left after two came to nothing', 'ends having spent its iterations, without looking into why, when none is left after two came to nothing', 'keeps going after one iteration that came to nothing, when the next finds something' and 'ends stalled without running when the best config so far fails none of the searched tasks'.",
    limits:
      'Up to six rounds and five results of one candidate each, whose replays all finish, with money to spare. At most four results when a person asks for something. Nothing is asked and no candidate is added while the search looks into why it stalled.',
  },
  owns: [
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.ask',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.request',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.requestsTaken',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.reflectingOn',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.recordCause',
    'src/contexts/replays/domain/value-objects/search-iteration.vo.ts#SearchIteration.cameToNothing',
  ],
  histories: [1, 2, 3, 4, 5, 6].flatMap((budget) =>
    [
      ...sequences<CameTo>(CAME_TO, 5),
      ...sequences<CameTo>([...CAME_TO, ASKED, BOTH], 4).filter((each) =>
        each.some(asks),
      ),
    ].flatMap((cameTo) =>
      LOOKS.map((look): Rounds => ({ budget, cameTo, look })),
    ),
  ),
  label: ({ budget, cameTo, look }) =>
    `${budget} round(s): ${cameTo.join('; ') || 'none yet'}; a look finds ${look}`,
  model: ({ budget, cameTo, look }) => {
    const kinds: RoundKind[] = ['propose'];
    // Of what people wanted, in order: whether the search took it. Once it ended, an ask and a candidate are tried.
    let askWaits = false;
    const taken: boolean[] = [];
    const over = (because: string) => ({
      kinds,
      because,
      taken: [...taken, false, false],
    });
    let nothing = 0;

    for (const each of cameTo) {
      nothing = each === 'something better' ? 0 : nothing + 1;

      const left = budget - kinds.length;

      if (asks(each)) {
        askWaits ||= left > 0;
        taken.push(left > 0);
      }

      // It takes the next round, and leaves one to an ask that waits.
      const added = adds(each) && left > (askWaits ? 1 : 0);

      if (adds(each)) {
        taken.push(added);
      }
      if (kinds.length === budget) {
        return over('iterations-spent');
      }
      if (added) {
        kinds.push('request');
        continue;
      }
      if (askWaits) {
        kinds.push('propose');
        askWaits = false;
        continue;
      }
      if (nothing >= 2) {
        if (budget - kinds.length < 2) {
          return over('stalled');
        }
        kinds.push('reflect');
        if (look !== 'a cause the config can fix') {
          return over('stalled');
        }
        nothing = 0;
      }
      kinds.push('propose');
    }

    return { kinds, because: null, taken };
  },
  driver: noting(({ budget, cameTo, look }: Rounds, observe) => {
    const runIds = agentRuns();
    const taken: boolean[] = [];
    let search = searchOf(budget, runIds);
    const hears = (heardAs: ReturnType<typeof adding>): void => {
      search = heardAs.search;
      taken.push(heardAs.taken);
    };

    for (const [at, each] of cameTo.entries()) {
      if (search.current !== 'searching') {
        break;
      }

      const run = search.activeRun;
      const name = `try-${at}`;

      if (run) {
        search = proposed(search, run, name);
      } else {
        search = search.requestsTaken(
          () => replayNamed(name),
          later(1),
          runIds,
        );
      }
      if (asks(each)) {
        hears(asking(search, `asked-${at}`));
      }
      if (adds(each)) {
        hears(adding(search, `added-${at}`));
      }
      if (run) {
        search = search
          .recordRunEnd(run, { failed: false, started: true }, later(1), runIds)
          .recordAgentSpend(run, NO_SPEND, later(1), runIds);
      }

      const end: ReplayEndState = 'finished';

      search = ended(
        search,
        replayNamed(name),
        end,
        runIds,
        each === 'something better',
      );

      const reflecting = search.wantedIteration;

      if (reflecting?.reflects && reflecting.runId) {
        search = reflected(search, reflecting.runId, look, runIds);
      }
    }

    if (search.current !== 'searching') {
      hears(asking(search, 'asked-late'));
      hears(adding(search, 'added-late'));
    }

    observe('rounds', {
      kinds: search.iterations.map((each) => each.kind),
      because: search.stopReason,
      taken,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'rounds',
      'it goes on while a round may still find something',
      seen(observations, 'rounds'),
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
      name: 'it never searched',
      law: 'it goes on while a round may still find something',
      history: { enumerated: 0 },
      corrupt: saying('rounds', { kinds: [], because: null, taken: [] }),
    },
  ],
});
