// On which replay a station reads how often its judge agrees with itself, and what it says of it.
//
//   a stable reading; then a replay whose runs were judged once  // → the stable reading, and that a newer one is not judged twice
//   an unstable reading; then the config changes                 // → the unstable reading still holds, as read before the change
import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import {
  aReplay,
  candidateOf,
  endOf,
  FINGERPRINT,
  JUDGE,
  later,
  LIVE_FINGERPRINT,
  measuresOf,
  NOW,
  PASSED,
  runIds,
  slots,
} from '@replays/domain/replays.fake-spec';
import { setHealthOf } from '@replays/domain/services/set-health';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const LIVE = candidateOf(
  'live',
  'candidate_live',
  JUDGE,
  'npm test',
  LIVE_FINGERPRINT,
);

const EARLIER = candidateOf(
  'live',
  'candidate_earlier',
  JUDGE,
  'npm test',
  FINGERPRINT,
);

const TASKS = 5;

const EVERY_SECONDS = [
  'judged once',
  'judged again, no answer yet',
  'judged again, half in and agreeing',
  'judged again, half in and not agreeing',
  'judged twice, agreeing on 8 of 10',
  'judged twice, agreeing on 7 of 10',
  'judged twice, 1 failed, agreeing on 7 of 9',
  'judged again, every answer failed',
] as const;

type Seconds = (typeof EVERY_SECONDS)[number];

interface Answers {
  readonly in: number;
  readonly agreed: number;
  readonly failed: number;
}

// Of ten runs replayed: how many second judgings are in with a verdict, and how many of those agree with the first.
const SECONDS: Readonly<Record<Seconds, Answers | null>> = {
  'judged once': null,
  'judged again, no answer yet': { in: 0, agreed: 0, failed: 0 },
  'judged again, half in and agreeing': { in: 5, agreed: 5, failed: 0 },
  'judged again, half in and not agreeing': { in: 5, agreed: 2, failed: 0 },
  'judged twice, agreeing on 8 of 10': { in: 10, agreed: 8, failed: 0 },
  'judged twice, agreeing on 7 of 10': { in: 10, agreed: 7, failed: 0 },
  'judged twice, 1 failed, agreeing on 7 of 9': { in: 9, agreed: 7, failed: 1 },
  'judged again, every answer failed': { in: 0, agreed: 0, failed: 10 },
};

interface Replayed {
  readonly config: 'live' | 'before';
  // A calibration replays each task twice.
  readonly calibrates: boolean;
  readonly seconds: Seconds;
}

const REPLAYED: readonly Replayed[] = (['live', 'before'] as const).flatMap(
  (config) => [
    ...EVERY_SECONDS.map((seconds) => ({
      config,
      calibrates: true,
      seconds,
    })),
    { config, calibrates: false, seconds: 'judged once' as const },
  ],
);

// Which replay, by its place in the order they ended.
interface Reading {
  readonly on: number;
  readonly endedAt: number;
  readonly compared: number;
  readonly agreed: number;
  readonly pending: number;
  readonly unstable: boolean;
  readonly newer: { readonly on: number; readonly endedAt: number } | null;
  readonly earlierConfig: boolean;
  readonly measuring: boolean;
}

const verdictOf = (passes: boolean): JudgeVerdict =>
  JudgeVerdict.of({
    claimResults: [passes],
    claims: ['It drains the queue.'],
    passThreshold: 1,
    model: 'judge/model',
    reference: true,
    reasons: [],
    guidance: null,
  });

// How long after the start of the first replay the one at that place ended.
const endOfPlace = (place: number): number => 1_000_000 * (place + 1);

const replayedAt = (
  { config, calibrates, seconds }: Replayed,
  place: number,
): ReplayOutcome => {
  const candidate: Candidate = config === 'live' ? LIVE : EARLIER;
  const ended = endOfPlace(place);
  const started = aReplay({
    id: `replay_${place}`,
    candidate,
    count: TASKS,
    repeats: calibrates ? 2 : 1,
    ceiling: 100,
  });
  const reserved = started.reserving(
    slots(started.entries.length),
    runIds(),
    NOW,
  );
  const runs = reserved.entries.flatMap(({ run }) => (run ? [run] : []));
  const finished = runs.reduce(
    (replay, run) =>
      replay
        .confirm(run, candidate.fingerprint, NOW)
        .recordRunEnd(run, endOf('completed'))
        .measure(run, measuresOf(1), later(ended))
        .recordReview(run, PASSED, null, later(ended))
        .recordVerdict(run, verdictOf(true), later(ended)),
    reserved,
  );
  const second = SECONDS[seconds];

  if (second === null) {
    return finished.outcome();
  }

  return runs
    .reduce(
      (replay, run, at) =>
        at < second.in
          ? replay.recordRejudgment(run, verdictOf(at < second.agreed))
          : at < second.in + second.failed
            ? replay.recordRejudgingFailure(run, 'errored')
            : replay,
      finished.rejudgingRequested(),
    )
    .outcome();
};

const MADE = new Map<string, ReplayOutcome>();

const outcomeOf = (replayed: Replayed, place: number): ReplayOutcome => {
  const key = JSON.stringify([replayed, place]);
  const made = MADE.get(key) ?? replayedAt(replayed, place);

  MADE.set(key, made);

  return made;
};

const placeOf = (id: string): number => Number(id.replace('replay_', ''));

interface Placed extends Replayed {
  readonly place: number;
}

const pendingOf = ({ calibrates, seconds }: Replayed): number => {
  const second = SECONDS[seconds];

  return second ? (calibrates ? 10 : TASKS) - second.in - second.failed : 0;
};

const isReadInFull = (each: Replayed): boolean =>
  (SECONDS[each.seconds]?.in ?? 0) > 0 && pendingOf(each) === 0;

const canStillRead = (each: Replayed): boolean =>
  SECONDS[each.seconds] === null || pendingOf(each) > 0;

// The newest one read in full, else the newest one whose second judgings were asked for.
const readAmong = (newestFirst: readonly Placed[]): Placed | null =>
  newestFirst.find(isReadInFull) ??
  newestFirst.find((each) => SECONDS[each.seconds] !== null) ??
  null;

const newerOf = ({ place }: Placed): NonNullable<Reading['newer']> => ({
  on: place,
  endedAt: endOfPlace(place),
});

const expectedOf = (history: readonly Replayed[]): Reading | null => {
  const newestFirst = history
    .map((each, place): Placed => ({ ...each, place }))
    .sort((one, other) => other.place - one.place);
  const live = newestFirst.filter((each) => each.config === 'live');
  const newest = live.find((each) => each.calibrates) ?? null;
  const readingOf = (read: Placed): Reading => {
    const second = SECONDS[read.seconds] ?? { in: 0, agreed: 0 };

    return {
      on: read.place,
      endedAt: endOfPlace(read.place),
      compared: second.in,
      agreed: second.agreed,
      pending: pendingOf(read),
      unstable: second.in > 0 && 10 * second.agreed < 8 * second.in,
      newer: null,
      earlierConfig: false,
      measuring: false,
    };
  };
  const current = readAmong(live);

  if (!current || !isReadInFull(current)) {
    const before = readAmong(
      newestFirst.filter((each) => each.config === 'before'),
    );
    const held = before && readingOf(before);

    if (held?.unstable) {
      const measuring = current !== null && pendingOf(current) > 0;
      const waiting = live.find(
        (each) => each.calibrates && canStillRead(each),
      );

      return {
        ...held,
        earlierConfig: true,
        measuring,
        newer: measuring || !waiting ? null : newerOf(waiting),
      };
    }
  }

  return (
    current && {
      ...readingOf(current),
      newer:
        newest && newest.place > current.place && canStillRead(newest)
          ? newerOf(newest)
          : null,
    }
  );
};

const sinceNow = (at: Date): number => at.getTime() - NOW.getTime();

const readOn = (replays: readonly ReplayOutcome[]): Reading | null => {
  const { judge } = setHealthOf(
    replays,
    [LIVE, EARLIER],
    LIVE_FINGERPRINT,
    0.05,
  );

  return (
    judge && {
      on: placeOf(judge.replayId.value),
      endedAt: sinceNow(judge.readAt),
      compared: judge.compared,
      agreed: judge.agreed,
      pending: judge.pending,
      unstable: judge.unstable,
      newer: judge.newer && {
        on: placeOf(judge.newer.replayId.value),
        endedAt: sinceNow(judge.newer.at),
      },
      earlierConfig: judge.earlierConfig,
      measuring: judge.measuring,
    }
  );
};

oracleProperty({
  id: 'replays-judge-reading',
  law: {
    statement:
      'How often a station’s judge agrees with itself is read on the newest replay of the live config whose runs were all judged twice, with at least one verdict to compare; while there is none, on the newest whose second judgings were asked for, as far as they are in; it says when that replay ended. The judge is unstable when fewer than 80% of the pairs agree: 8 of 10 is enough. The reading names, with its end, a newer replay of the live config, one that ran each task twice, that can still read the judge, and never one that has nothing left to judge. After the config changed, an unstable reading of the config before holds until the live one is read in full, and says so; a stable one does not hold. The order in which the replays are read from the store changes nothing.',
    authority:
      "set-health.ts, at judgeOf: 'The judge is read on the newest replay of the live config whose runs were judged twice, all of them back, else still coming', and at judgeUnderOf: 'an unstable reading under a config live before it still holds, so a changed judge is never taken as stable on silence; a stable one does not hold.' set-health.spec.ts: 'marks it unstable below 80%' and 'says nothing of a newer reading that has no run left to judge twice'.",
    limits:
      'Up to three finished replays of the whole set, of two configs, each ended at its own time, with ten runs, or five where each task ran once. What a reading of half the pairs may refuse is as the code has it, not a rule anybody wrote down. Which replays a station keeps for its health, a calibration under way and searches’ own replays are not covered.',
  },
  owns: [
    'src/contexts/replays/domain/services/set-health.ts#setHealthOf',
    'src/contexts/replays/domain/services/set-health.ts#judgeOf',
    'src/contexts/replays/domain/services/set-health.ts#judgeUnderOf',
    'src/contexts/replays/domain/services/set-health.ts#judgeConsistencyOf',
  ],
  histories: sequences(REPLAYED, 3),
  label: (history) =>
    history
      .map(
        ({ config, calibrates, seconds }) =>
          `${config === 'live' ? 'live config' : 'config before'}${calibrates ? '' : ', each task once'}, ${seconds}`,
      )
      .join('; ') || 'nothing',
  model: expectedOf,
  driver: noting((history: readonly Replayed[], observe) => {
    const outcomes = history.map(outcomeOf);

    observe('reading', readOn(outcomes));
    observe('reading the other way', readOn([...outcomes].reverse()));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'reading',
      'the judge is read where it was read last in full',
      seen(observations, 'reading'),
      expected,
    ) ??
    differs(
      'reading the other way',
      'the judge is read where it was read last in full',
      seen(observations, 'reading the other way'),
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
      name: 'a replay nobody made is read',
      law: 'the judge is read where it was read last in full',
      history: { enumerated: 0 },
      corrupt: saying('reading', { on: 9 }),
    },
  ],
});
