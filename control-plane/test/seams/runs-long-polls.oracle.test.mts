// When a long poll looks for work again, for signals at any moments of its window.
//
//   signals at 1 and 2 ms      // → tries at 0 and 500 ms: one answers both
//   a signal at 9.6 s          // → tries at 0 and 9.6 s
//   signals at 9.5 and 9.6 s   // → tries at 0 and 9.5 s: no room for another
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

oracleProperty({
  id: 'runs-long-polls',
  law: {
    statement:
      'A long poll that finds nothing tries at once, then again for every signal: at the signal, but never sooner than 500 ms after its last try, and one try answers all signals before it. It tries no more once 500 ms after its last try is the end of its window or later. It tries for no other reason, and answers with nothing by the end of its window.',
    authority:
      "long-poll.spec.ts: 'tries once and gives nothing when no signal comes before the window ends', 'tries again when a watched topic is signalled while it waits', and the test this one replaces, 'tries again after every signal that leaves room for a try, never sooner than 500 ms after the last try'. That it never tries at the very end of its window is the code's own.",
    limits:
      'One topic, a window of 10 s, and tries that take no time and find nothing. A signal while a try reads, another topic, and a stop are in plain tests.',
  },
  owns: [
    'src/contexts/runs/application/services/long-poll.ts#LongPoll.polled',
    'src/contexts/runs/application/services/long-poll.ts#LongPoll.slept',
  ],
  histories: choices(MOMENTS),
  label: (signals) => `signals at ${signals.join(', ') || 'no time'}`,
  resolve: (signals: readonly number[]) => signals,
  model: (signals) => {
    const tries = [0];
    let last = 0;

    for (const signal of signals) {
      // One before the last try is answered by it. A try due at the moment of a signal comes first.
      if (signal >= last && last + GAP < WINDOW) {
        last = Math.max(signal, last + GAP);
        tries.push(last);
      }
    }

    return { tries, found: null };
  },
  driver: noting(async (signals, observe) => {
    const clock = virtualClock();
    const work = new InMemoryWorkSignals();
    const poll = new LongPoll(clock, telemetryInMemory(), work, WINDOW);
    const tries: number[] = [];
    let found: unknown = 'no answer yet';
    const polled = poll
      .polled(async (): Promise<string | null> => {
        tries.push(clock.at() - clock.start);

        return null;
      }, WORK)
      .then((answer) => {
        found = answer;
      });

    for (const signal of signals) {
      await clock.advanceTo(clock.start + signal);
      work.signal(WORK);
    }

    await clock.advanceTo(clock.start + WINDOW);
    observe('poll', { tries: [...tries], found });
    await polled;
  }),
  check: (_signals, observations, expected): Verdict =>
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
      corrupt: saying('poll', { tries: [0], found: null }),
    },
  ],
});
