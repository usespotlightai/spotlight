// When an unstable judge refuses a search, also while second verdicts are still to come.
//
//   1 of 10 second verdicts in, and it disagrees  // → refused already
//   5 of 10 in, 4 agree                           // → not refused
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
import { setVerdict } from '@replays/domain/services/search-schedule';
import { searchWarningsOf } from '@replays/domain/services/search-warnings';
import { setHealthOf } from '@replays/domain/services/set-health';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const LIVE = candidateOf(
  'live',
  'candidate_live',
  JUDGE,
  'npm test',
  LIVE_FINGERPRINT,
);

const BEFORE = candidateOf(
  'live',
  'candidate_before',
  JUDGE,
  'npm test',
  FINGERPRINT,
);

const RUNS = 10;

// Of ten runs asked about again: how many second verdicts are in, and how many of those agree with the first.
interface Seconds {
  readonly in: number;
  readonly agreed: number;
}

// A calibration of the live config and one of the config before it; null where there was none.
interface History {
  readonly before: Seconds | null;
  readonly live: Seconds | null;
}

const EVERY_SECONDS: readonly Seconds[] = Array.from(
  { length: RUNS + 1 },
  (_, count) => count,
).flatMap((count) =>
  Array.from({ length: count + 1 }, (_, agreed) => ({ in: count, agreed })),
);

const HISTORIES: readonly History[] = [null, ...EVERY_SECONDS].flatMap(
  (before) => [null, ...EVERY_SECONDS].map((live) => ({ before, live })),
);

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

const calibrated = (
  id: string,
  candidate: Candidate,
  ended: number,
  seconds: Seconds,
): ReplayOutcome => {
  const started = aReplay({
    id,
    candidate,
    count: RUNS / 2,
    repeats: 2,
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

  return runs
    .slice(0, seconds.in)
    .reduce(
      (replay, run, at) =>
        replay.recordRejudgment(run, verdictOf(at < seconds.agreed)),
      finished.rejudgingRequested(),
    )
    .outcome();
};

const MADE = new Map<string, ReplayOutcome>();

const once = (key: string, make: () => ReplayOutcome): ReplayOutcome => {
  const made = MADE.get(key) ?? make();

  MADE.set(key, made);

  return made;
};

const outcomesOf = ({ before, live }: History): readonly ReplayOutcome[] => [
  ...(before
    ? [
        once(`before ${before.in} ${before.agreed}`, () =>
          calibrated('replay_before', BEFORE, 1_000_000, before),
        ),
      ]
    : []),
  ...(live
    ? [
        once(`live ${live.in} ${live.agreed}`, () =>
          calibrated('replay_live', LIVE, 2_000_000, live),
        ),
      ]
    : []),
];

const isUnstable = (seconds: Seconds | null): boolean =>
  seconds !== null && seconds.in > 0 && 10 * seconds.agreed < 8 * seconds.in;

const refusesOf = ({ before, live }: History): boolean =>
  live?.in === RUNS ? isUnstable(live) : isUnstable(before) || isUnstable(live);

const said = (seconds: Seconds | null): string =>
  seconds
    ? `${seconds.in} of ${RUNS} second verdicts in, ${seconds.agreed} agreeing`
    : 'not calibrated';

oracleProperty({
  id: 'replays-judge-refusals',
  law: {
    statement:
      'A search is refused as the judge is unstable when, of the second verdicts that are in, fewer than 80% agree with the first: from the first one on, however many are still to come. Until those of the live config are all in, an unstable judge of the config before refuses as well. Nothing else about second verdicts refuses a search.',
    authority:
      "The code's own: set-health.ts reads a replay whose second judgings are 'all of them back, else still coming', and at judgeUnderOf 'a few second verdicts back do not lift the hold'. That a part of them refuses already is as Spotlight does it today, not a rule anybody wrote down; it is held here so that a change of what is said about it changes no decision.",
    limits:
      'One calibration of the live config and one of the config before, of ten runs each, every second verdict given or still to come, none failed. The decision is the schedule’s, with everything else in order; a search a person starts reads the same warnings, which this does not run.',
  },
  owns: [
    'src/contexts/replays/domain/services/search-schedule.ts#setVerdict',
    'src/contexts/replays/domain/services/search-warnings.ts#searchWarningsOf',
  ],
  histories: HISTORIES,
  label: ({ before, live }) =>
    `config before: ${said(before)}; live config: ${said(live)}`,
  model: refusesOf,
  driver: noting((history: History, observe) => {
    const verdict = setVerdict({
      now: NOW,
      periodMs: 86_400_000,
      tooSmall: false,
      calibrating: false,
      awaitingLiveRuns: false,
      warnings: searchWarningsOf(
        setHealthOf(
          outcomesOf(history),
          [LIVE, BEFORE],
          LIVE_FINGERPRINT,
          0.05,
        ),
        CalibrationStandard.of({}),
        null,
      ),
      objective: 'success',
      freshHeldOut: true,
      affordable: true,
      agent: null,
      needsAgent: false,
    });

    observe('decided', verdict.kind === 'skip' ? verdict.reason : verdict.kind);
  }),
  check: (_history, observations, refuses): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'decided',
      'fewer than 80% of the verdicts that are in refuse a search',
      seen(observations, 'decided'),
      refuses ? 'judge-unstable' : 'go',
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
      name: 'a station with nothing judged twice is refused',
      law: 'fewer than 80% of the verdicts that are in refuse a search',
      history: { enumerated: 0 },
      corrupt: saying('decided', 'judge-unstable'),
    },
  ],
});
