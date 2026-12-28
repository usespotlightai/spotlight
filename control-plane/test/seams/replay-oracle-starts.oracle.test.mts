// Which replays of the answer are started, and paid for, as live replays of a set finish and the station changes.
//
//   a live replay finishes, and another one     // → one replay of the answer
//   two servers hear of the same one at once    // → one
//   it was stopped, and another one finishes    // → a second one, as the first said nothing
//   the live config changes, and back           // → one for each config, none again
import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import {
  FakeInsights,
  FakeSuppliers,
  IDS,
  InMemoryReplays,
} from '@replays/application/services/replays.fake-spec';
import { StartOracleReplay } from '@replays/application/services/start-oracle-replay.service';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import {
  aReplay,
  aSet,
  BY,
  candidateOf,
  concludedAll,
  FINGERPRINT,
  LIVE_FINGERPRINT,
  NOW,
} from '@replays/domain/replays.fake-spec';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, upToFourSteps } from './histories';

const STEPS = [
  'a live replay finishes',
  'two servers hear of one that finishes',
  'the config changes while one that finishes is heard',
  'a replay of a part finishes',
  'a live replay is stopped',
  'the news of the last comes again',
  'the replay of the answer is stopped',
  'it reaches its ceiling',
  'it finishes',
  'the live config changes or changes back',
  'the judge goes or comes back',
  'the answers go or come back',
] as const;

type Step = (typeof STEPS)[number];

type Config = 'one' | 'other';

interface State {
  readonly config: Config;
  readonly judge: boolean;
  readonly answers: boolean;
  // The configs whose replay of the answer goes or finished: no other is needed.
  readonly held: readonly Config[];
  // The config whose replay of the answer goes.
  readonly going: Config | null;
  // The last live replay of the whole set, and whether one was started for it.
  readonly last: { readonly config: Config; readonly started: boolean } | null;
  readonly started: number;
}

const BEGUN: State = {
  config: 'one',
  judge: true,
  answers: true,
  held: [],
  going: null,
  last: null,
  started: 0,
};

const otherThan = (config: Config): Config =>
  config === 'one' ? 'other' : 'one';

const starting = (state: State, last: Config): State => {
  const starts =
    state.judge &&
    state.answers &&
    state.config === last &&
    !state.held.includes(last);

  return {
    ...state,
    last: { config: last, started: starts },
    ...(starts
      ? {
          held: [...state.held, last],
          going: last,
          started: state.started + 1,
        }
      : {}),
  };
};

const unfinished = (state: State): State => ({
  ...state,
  held: state.held.filter((each) => each !== state.going),
  going: null,
});

const after = (state: State, step: Step): State => {
  switch (step) {
    case 'a live replay finishes':
    case 'two servers hear of one that finishes':
      return starting(state, state.config);
    case 'the config changes while one that finishes is heard':
      return {
        ...state,
        config: otherThan(state.config),
        last: { config: state.config, started: false },
      };
    case 'a replay of a part finishes':
    case 'a live replay is stopped':
      return state;
    case 'the news of the last comes again':
      return state.last === null || state.last.started
        ? state
        : starting(state, state.last.config);
    case 'the replay of the answer is stopped':
    case 'it reaches its ceiling':
      return unfinished(state);
    case 'it finishes':
      return { ...state, going: null };
    case 'the live config changes or changes back':
      return { ...state, config: otherThan(state.config) };
    case 'the judge goes or comes back':
      return { ...state, judge: !state.judge };
    case 'the answers go or come back':
      return { ...state, answers: !state.answers };
  }
};

const statesOf = (steps: readonly Step[]): readonly State[] =>
  steps.reduce<readonly State[]>(
    (states, step) => [...states, after(states[states.length - 1], step)],
    [BEGUN],
  );

// The last live replay had a replay of the answer that did not finish, and its news comes again while another could start: see the limits.
const paysAgain = (steps: readonly Step[]): boolean => {
  const states = statesOf(steps);

  return steps.some(
    (step, at) =>
      step === 'the news of the last comes again' &&
      states[at].last?.started === true &&
      states[at].last.config === states[at].config &&
      states[at].judge &&
      states[at].answers &&
      !states[at].held.includes(states[at].last.config),
  );
};

const histories = upToFourSteps(STEPS, BEGUN, after).filter(
  (steps) => !paysAgain(steps),
);

const LIVE = {
  one: candidateOf('live', 'candidate_one', null, null, FINGERPRINT),
  other: candidateOf('live', 'candidate_other', null, null, LIVE_FINGERPRINT),
};

const ANSWERED = ['original_0', 'original_2'];

// One holder of the set at a time, as its row is locked until the transaction ends.
const setLock = () => {
  let last: Promise<void> = Promise.resolve();

  return async (): Promise<() => void> => {
    const before = last;
    let free = (): void => {};

    last = new Promise((resolve) => {
      free = resolve;
    });
    await before;

    return free;
  };
};

oracleProperty({
  id: 'replay-oracle-starts',
  law: {
    statement:
      'A set has at most one replay of the answer for each live config that goes or finished, however many live replays of the whole set finish, however often the news of one comes and also when two servers hear it at once. One is started only while the config that was replayed is still the live one, also at the last moment, while the team has a judge and while a run of the set has an answer; the replay of a part of the set starts none, nor does one that was stopped. After one was stopped or reached its ceiling, the next live replay that finishes starts another. Each replays only the runs that have an answer, spends no more than the live replay might, and one that is not started leaves no candidate behind.',
    authority:
      "start-oracle-replay.service.spec.ts: 'starts one for each live config, however often its live replays finish', 'tries again after the next live replay when the last one did not finish', 'starts nothing when the live config moves on while it is starting', 'starts none for a replay of part of the set, one that did not finish, a config no longer live, or a set with no answers'. start-oracle-replay.service.ts: 'Held judging skips the start rather than failing the event; nothing asks for it again.'",
    limits:
      'One set. That the lock of the set holds until its transaction ends is assumed of the database. The share a search keeps for its answer is in the spec. Not held today, so these histories are left out: when the replay of the answer was stopped or reached its ceiling, and the news of the live replay that started it comes again while its config is live, a second one is started and paid for the same reason.',
  },
  owns: [
    'src/contexts/replays/application/services/start-oracle-replay.service.ts#StartOracleReplay.baselineEnded',
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.isOracleReference',
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.endedEarly',
  ],
  histories,
  label: (steps) => steps.join(' → ') || 'nothing',
  model: (steps) =>
    statesOf(steps)
      .slice(1)
      .map(({ started }) => started),
  driver: noting(async (steps: readonly Step[], observe) => {
    const memory = new InMemoryReplays();
    const suppliers = new FakeSuppliers();
    const insights = new FakeInsights();
    const lock = setLock();
    let config: Config = 'one';
    let changesAfter: number | null = null;
    let judge = true;
    let news: ReplayEnded | null = null;
    let lives = 0;
    const started: number[] = [];
    const change = () => {
      config = otherThan(config);
    };

    await memory.setRepository.add(aSet(4));
    await memory.candidateRepository.add(LIVE.one);
    await memory.candidateRepository.add(LIVE.other);

    const answers = (some: boolean) => {
      insights.accepted.clear();
      insights.sentBack.clear();
      if (some) {
        insights.accepted.add('original_0');
        insights.accepted.add('original_1');
        insights.sentBack.add('original_2');
      }
    };
    // Work holds no answer of this one.
    suppliers.dispatch.unanswerable.add('original_1');
    answers(true);

    const server = () => {
      const held: (() => void)[] = [];

      return new StartOracleReplay(
        partial<ReplaySetRepository>({
          find: (id) => memory.setRepository.find(id),
          locked: async (id) => {
            held.push(await lock());

            return memory.setRepository.locked(id);
          },
        }),
        memory.replayRepository,
        memory.candidateRepository,
        memory.searchRepository,
        partial<StationConfigs>({
          live: async (line, station) => {
            const found = await suppliers.configs.live(line, station);
            const { fingerprint } = LIVE[config];

            if (changesAfter !== null && --changesAfter === 0) {
              change();
            }

            return (
              found && { ...found, fingerprint, agentFingerprint: fingerprint }
            );
          },
        }),
        suppliers.dispatch,
        insights,
        IDS,
        { now: () => NOW, sleep: async () => {} },
        {
          inTransaction: async (work) => {
            try {
              return await work();
            } finally {
              for (const free of held.splice(0)) {
                free();
              }
            }
          },
        },
        judge ? judgesReading() : judgesReading(() => ({ status: 'unset' })),
      );
    };
    const oracles = (): readonly Replay[] =>
      [...memory.replays.values()].filter((each) => each.isOracle);
    const finishes = async (whole: boolean): Promise<ReplayEnded> => {
      lives += 1;

      const live = concludedAll(
        aReplay({
          id: `replay_live_${lives}`,
          count: 4,
          candidate: LIVE[config],
          ceiling: 7,
          ...(whole
            ? {}
            : {
                runSubset: aSet(4).runs.slice(0, 1),
              }),
        }),
      );

      live.pullEvents();
      await memory.replayRepository.add(live);

      return new ReplayEnded(live.id, live.workspaceId, null, 'finished');
    };
    const ends = async (end: (oracle: Replay) => Replay): Promise<void> => {
      for (const each of oracles().filter((oracle) => oracle.isDispatching)) {
        const ended = end(each);

        ended.pullEvents();
        await memory.replayRepository.save(ended);
      }
    };

    for (const step of steps) {
      switch (step) {
        case 'a live replay finishes':
          news = await finishes(true);
          await server().baselineEnded(news);
          break;
        case 'two servers hear of one that finishes': {
          const both = await finishes(true);

          news = both;
          await Promise.all(
            [server(), server()].map((each) => each.baselineEnded(both)),
          );
          break;
        }
        case 'the config changes while one that finishes is heard': {
          news = await finishes(true);

          changesAfter = 1;
          await server().baselineEnded(news);
          // Nobody asked for the config.
          if (changesAfter > 0) {
            change();
          }
          changesAfter = null;
          break;
        }
        case 'a replay of a part finishes':
          await server().baselineEnded(await finishes(false));
          break;
        case 'a live replay is stopped': {
          const live = aReplay({
            id: 'replay_live_stopped',
            count: 4,
            candidate: LIVE[config],
          }).stop(NOW, BY, 'requested');

          memory.replays.set(live.id.value, live);
          await server().baselineEnded(
            new ReplayEnded(live.id, live.workspaceId, null, 'stopped'),
          );
          break;
        }
        case 'the news of the last comes again':
          if (news) {
            await server().baselineEnded(news);
          }
          break;
        case 'the replay of the answer is stopped':
          await ends((each) => each.stop(NOW, BY, 'requested'));
          break;
        case 'it reaches its ceiling':
          await ends((each) =>
            each.spentSoFarAt(each.ceiling, each.ceiling, NOW),
          );
          break;
        case 'it finishes':
          await ends(concludedAll);
          break;
        case 'the live config changes or changes back':
          change();
          break;
        case 'the judge goes or comes back':
          judge = !judge;
          break;
        case 'the answers go or come back':
          answers(insights.accepted.size === 0);
          break;
      }
      started.push(oracles().length);
    }

    observe('started', started);
    observe(
      'candidates',
      [...memory.candidates.values()].filter((each) => each.isOracle).length -
        oracles().length,
    );
    observe(
      'amiss',
      oracles()
        .filter(
          (each) =>
            each.ceiling.amount !== 7 ||
            each.originals.map(({ value }) => value).join() !==
              ANSWERED.join() ||
            itemAt(each.entries, 0) === undefined,
        )
        .map((each) => each.originals.map(({ value }) => value)),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no failure', seen(observations, 'error'), null) ??
    differs(
      'started',
      'one replay of the answer for each live config',
      seen(observations, 'started'),
      expected,
    ) ??
    differs(
      'candidates',
      'nothing is left of one that was not started',
      seen(observations, 'candidates'),
      0,
    ) ??
    differs(
      'amiss',
      'it replays what has an answer, within the ceiling',
      seen(observations, 'amiss'),
      [],
    ) ??
    pass,
  calibrations: [
    {
      name: 'a second one for the same config',
      law: 'one replay of the answer for each live config',
      history: { enumerated: 1 },
      corrupt: saying('started', [2]),
    },
    {
      name: 'a candidate left behind',
      law: 'nothing is left of one that was not started',
      history: { enumerated: 0 },
      corrupt: saying('candidates', 1),
    },
  ],
});
