// When a long poll looks for work again, for signals at any moments of its window.
//
//   signals at 1 and 2 ms      // → tries at 0 and 500 ms: one answers both
//   a signal at 9.6 s          // → tries at 0 and 9.6 s
//   signals at 9.5 and 9.6 s   // → tries at 0 and 9.5 s: no room for another
//   a signal at 1 ms, stopped at 250 ms  // → one try, and it answers with nothing at 250 ms
import { InMemoryWorkSignals } from '@platform/signals/in-memory-work-signals';
import { LongPoll } from '@runs/application/services/long-poll';
import { virtualClock } from '@runs/application/services/virtual-clock.fake-spec';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { workIn } from '@shared-kernel/application/ports/work-signals.port';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const WINDOW = 10_000;
const GAP = 500;
const WORK = [workIn('ws_1')];

// Milliseconds into the window: about the gap after the first try, in the middle, and about the last moment that leaves room.
const MOMENTS = [
  0, 1, 499, 500, 501, 999, 1_000, 1_001, 5_000, 9_499, 9_500, 9_501, 9_999,
] as const;

const choices = (moments: readonly number[]): (readonly number[])[] =>
  moments.reduce<(readonly number[])[]>(
    (chosen, moment) => [...chosen, ...chosen.map((each) => [...each, moment])],
    [[]],
  );

type Stop = 'before it begins' | 'while it first tries' | number;

interface History {
  readonly signals: readonly number[];
  // One more signal comes while the first try reads.
  readonly whileReading: boolean;
  readonly stop: Stop | null;
  // The number of the try that finds something.
  readonly finds: number | null;
}

// Never at the moment of a signal or a try, so that it is plain which comes first.
const STOPS: readonly (Stop | null)[] = [
  null,
  'before it begins',
  'while it first tries',
  250,
  750,
  5_250,
  9_750,
];

const HISTORIES: readonly History[] = [
  ...choices(MOMENTS).map((signals): History => ({
    signals,
    whileReading: false,
    stop: null,
    finds: null,
  })),
  // All of these but the ones above.
  ...choices([1, 501, 5_000, 9_499, 9_500])
    .flatMap((signals) =>
      [false, true].flatMap((whileReading) =>
        STOPS.flatMap((stop) =>
          [null, 1, 2, 3].map((finds): History => ({
            signals,
            whileReading,
            stop,
            finds,
          })),
        ),
      ),
    )
    .filter(
      ({ whileReading, stop, finds }) =>
        whileReading || stop !== null || finds !== null,
    ),
];

oracleProperty({
  id: 'runs-long-polls',
  law: {
    statement:
      'A long poll that finds nothing tries at once, then again for every signal: at the signal, but never sooner than 500 ms after its last try, and one try answers all signals before it. It tries no more once 500 ms after its last try is the end of its window or later. It tries for no other reason, and answers with nothing at the end of its window, or as soon as a signal leaves no room for a try. What a try finds is its answer at once. Stopped, it tries no more and answers with nothing at once. Once it answered it watches no topic and waits for no time.',
    authority:
      "long-poll.spec.ts: 'tries once and gives nothing when no signal comes before the window ends', 'tries again when a watched topic is signalled while it waits', and the test this one replaces, 'tries again after every signal that leaves room for a try, never sooner than 500 ms after the last try'. Also 'tries again when a signal comes while an attempt reads', 'claims nothing after it stops', 'ends a waiting poll at once when it stops', 'ends at once when it stops while an attempt reads', 'ends at once when it stops between a signal and the next try' and 'stops watching once it answers'. That it never tries at the very end of its window, and answers early when no try has room, is the code's own.",
    limits:
      'One topic, a window of 10 s, and tries that take no time. A stop never comes at the moment of a signal or a try. Another topic, and which tries are traced, are in plain tests.',
  },
  owns: [
    'src/contexts/runs/application/services/long-poll.ts#LongPoll.polled',
    'src/contexts/runs/application/services/long-poll.ts#LongPoll.slept',
  ],
  histories: HISTORIES,
  label: ({ signals, whileReading, stop, finds }) =>
    [
      `signals at ${signals.join(', ') || 'no time'}`,
      ...(whileReading ? ['one while it first tries'] : []),
      ...(stop === null
        ? []
        : [`stopped ${typeof stop === 'number' ? `at ${stop}` : stop}`]),
      ...(finds === null ? [] : [`try ${finds} finds something`]),
    ].join('; '),
  resolve: (history: History) => history,
  model: ({ signals, whileReading, stop, finds }) => {
    const ends = (
      tries: readonly number[],
      found: string | null,
      at: number,
    ) => ({
      tries,
      found,
      at,
      watches: 0,
      waits: 0,
    });

    if (stop === 'before it begins') {
      return ends([], null, 0);
    }

    const tries = [0];
    const stopsAt = stop === 'while it first tries' ? 0 : (stop ?? WINDOW);
    let last = 0;

    if (finds === 1) {
      return ends(tries, 'work', 0);
    }
    for (const signal of whileReading ? [0, ...signals] : signals) {
      // One before the last try is answered by it. A try due at the moment of a signal comes first.
      if (signal < last) {
        continue;
      }
      if (signal >= stopsAt) {
        break;
      }
      if (last + GAP >= WINDOW) {
        return ends(tries, null, signal);
      }
      last = Math.max(signal, last + GAP);
      if (last >= stopsAt) {
        break;
      }
      tries.push(last);
      if (tries.length === finds) {
        return ends(tries, 'work', last);
      }
    }

    return ends(tries, null, stopsAt);
  },
  driver: noting(async (history, observe) => {
    const { signals, whileReading, stop, finds } = history;
    const clock = virtualClock();
    const work = new InMemoryWorkSignals();
    let watches = 0;
    const waiting = new Set<object>();
    const poll = new LongPoll(
      {
        now: clock.now,
        sleep: async (ms, cancelled) => {
          const wait = {};

          waiting.add(wait);
          cancelled?.addEventListener('abort', () => waiting.delete(wait));
          await clock.sleep(ms, cancelled);
          waiting.delete(wait);
        },
      },
      telemetryInMemory(),
      {
        signal: (topics) => work.signal(topics),
        watch: (topics, heard) => {
          const unwatch = work.watch(topics, heard);

          watches += 1;

          return () => {
            watches -= 1;
            unwatch();
          };
        },
      },
      WINDOW,
    );
    const tries: number[] = [];
    let found: unknown = 'no answer yet';
    let at: number | null = null;
    let left: number | null = null;

    if (stop === 'before it begins') {
      poll.stop();
    }

    const polled = poll
      .polled(async (): Promise<string | null> => {
        tries.push(clock.at() - clock.start);
        if (tries.length === 1 && whileReading) {
          work.signal(WORK);
        }
        if (tries.length === 1 && stop === 'while it first tries') {
          poll.stop();
        }

        return tries.length === finds ? 'work' : null;
      }, WORK)
      .then((answer) => {
        found = answer;
        at = clock.at() - clock.start;
        // Read now: a wait that it left behind would be over by the end of the window.
        left = waiting.size;
      });

    const moments = [
      ...signals.map((moment) => ({
        moment,
        comes: () => work.signal(WORK),
      })),
      ...(typeof stop === 'number'
        ? [{ moment: stop, comes: () => poll.stop() }]
        : []),
    ].sort((one, other) => one.moment - other.moment);

    for (const { moment, comes } of moments) {
      await clock.advanceTo(clock.start + moment);
      comes();
    }

    await clock.advanceTo(clock.start + WINDOW);
    await polled;
    observe('poll', { tries: [...tries], found, at, watches, waits: left });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'poll',
      'tries for each signal, 500 ms apart',
      seen(observations, 'poll'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it never tries again',
      law: 'tries for each signal, 500 ms apart',
      history: { enumerated: 1 },
      corrupt: saying('poll', {
        tries: [0],
        found: null,
        at: WINDOW,
        watches: 0,
        waits: 0,
      }),
    },
  ],
});
