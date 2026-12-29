// Which runs of a calibration the judge is asked about a second time, how often, and what its two answers say of it.
//
//   both runs are judged  // → each is asked again, once
//   run 1 passes; run 2 cannot be judged; run 1 does not pass the second time  // → 1 compared, 0 agreed; run 1 still passed
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayRecheckRequested } from '@replays/domain/events/replay-recheck-requested.event';
import { ReplayRejudgingRequested } from '@replays/domain/events/replay-rejudging-requested.event';
import {
  aReplay,
  BY,
  candidateOf,
  endOf,
  FINGERPRINT,
  JUDGE,
  later,
  measuresOf,
  NOW,
  PASSED,
  runIds,
  slots,
} from '@replays/domain/replays.fake-spec';
import { claimFlipsOf } from '@replays/domain/services/claim-flips';
import { judgedTwiceOf } from '@replays/domain/services/judge-self-agreement';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const RUNS = [RunId.of('replay_run_0'), RunId.of('replay_run_1')] as const;

const CLAIMS = ['It drains.', 'It keeps the order.', 'It logs.'];

const ANSWERS = [
  'it passes',
  'it passes but for one claim',
  'it does not pass',
  'it cannot be judged',
] as const;

type Answer = (typeof ANSWERS)[number];

// Whether each claim holds; two of the three are enough to pass.
const CLAIMS_HELD: Readonly<Record<Answer, readonly boolean[] | null>> = {
  'it passes': [true, true, true],
  'it passes but for one claim': [true, true, false],
  'it does not pass': [false, true, false],
  'it cannot be judged': null,
};

const STEPS = [
  'run 1 is judged',
  'run 2 is judged',
  'run 1 is judged again',
  'run 2 is judged again',
  'a person stops it',
  'Spotlight asks for second judgings',
] as const;

// After every other step: an answer that comes twice, the other way.
const TOLD_TWICE = 'run 1 is judged again, the other way';

type Step = (typeof STEPS)[number] | typeof TOLD_TWICE;

interface History {
  readonly calibration: boolean;
  // What the judge says of run 1, the first and the second time.
  readonly first: Answer;
  readonly second: Answer;
  readonly steps: readonly Step[];
}

// What it says of run 2, claim by claim: two verdicts that do not agree, on one claim only.
const OF_RUN_2 = [
  [false, true, true],
  [false, true, false],
] as const;

// Why the judge gives no verdict: another reason the second time.
const UNJUDGED = { first: 'errored', second: 'unreadable' } as const;

type Held = readonly boolean[] | null;

interface Pair {
  readonly position: number;
  readonly first: readonly boolean[];
  readonly second: readonly boolean[];
}

interface After {
  // How often a second judging of each run was asked for: each is a judge session that is paid for.
  readonly asked: readonly number[];
  // How often the check of each run was asked for again, which goes with the end of a calibration only.
  readonly checkedAgain: readonly number[];
  // The runs with two verdicts, and which came first.
  readonly pairs: readonly Pair[];
  readonly agreed: number;
  readonly changedClaims: Readonly<Record<string, number>>;
  // On how many runs each changed, in the order they are listed in: the most first.
  readonly mostFirst: readonly number[];
  // Why a second judging gave no verdict.
  readonly unjudged: readonly (string | null)[];
  readonly leftToAsk: number;
  // What each run counts as, which is the first judging's to say.
  readonly succeeded: readonly (boolean | null)[];
}

const passes = (held: Held): boolean | null =>
  held && held.filter(Boolean).length >= 2;

const otherWay = (answer: Answer): Answer =>
  passes(CLAIMS_HELD[answer]) === true ? 'it does not pass' : 'it passes';

const FULL_ORDERS = orders(STEPS).filter(
  (each) => each.length === STEPS.length,
);

const HISTORIES: readonly History[] = [true, false].flatMap((calibration) =>
  ANSWERS.flatMap((first) =>
    ANSWERS.flatMap((second) =>
      FULL_ORDERS.map((steps) => ({
        calibration,
        first,
        second,
        // Spotlight asks a second time at the end, when some runs may still wait and others were asked about.
        steps: [...steps, TOLD_TWICE, 'Spotlight asks for second judgings'],
      })),
    ),
  ),
);

const verdictOf = (held: Held): JudgeVerdict | null =>
  held &&
  JudgeVerdict.of({
    claimResults: held,
    claims: CLAIMS,
    passThreshold: 0.6,
    model: 'judge/model',
    reference: true,
    reasons: [],
    guidance: null,
  });

// A replay of one task twice whose runs ended and wait for the judge.
const awaitingTheJudge = (calibration: boolean): Replay => {
  const started = aReplay({
    candidate: candidateOf('live', 'candidate_live', JUDGE, 'npm test'),
    count: 1,
    repeats: 2,
    calibration,
    ceiling: 100,
  }).reserving(slots(2), runIds(), NOW);
  const ran = RUNS.reduce(
    (replay, run) =>
      replay
        .confirm(run, FINGERPRINT, NOW)
        .recordRunEnd(run, endOf('completed'))
        .measure(run, measuresOf(1), later(61_000))
        .recordReview(run, PASSED, null, later(62_000)),
    started,
  );

  ran.pullEvents();

  return ran;
};

const countOn = (counts: number[], run: RunId): void => {
  RUNS.forEach((each, at) => {
    counts[at] = (counts[at] ?? 0) + (each.equals(run) ? 1 : 0);
  });
};

const judged = (replay: Replay, run: RunId, held: Held): Replay => {
  const verdict = verdictOf(held);

  return verdict
    ? replay.recordVerdict(run, verdict, later(63_000))
    : replay.recordJudgingFailure(run, UNJUDGED.first, later(63_000), BY);
};

const judgedAgain = (replay: Replay, run: RunId, held: Held): Replay => {
  const verdict = verdictOf(held);

  return verdict
    ? replay.recordRejudgment(run, verdict)
    : replay.recordRejudgingFailure(run, UNJUDGED.second);
};

oracleProperty({
  id: 'replays-second-judgings',
  law: {
    statement:
      'Once every run of a calibration is judged, the judge is asked again about each run it gave a verdict on, once. A replay that is no calibration, or one a person stopped, has its runs judged again only when Spotlight asks for it, and never a run that was asked about already. How often the judge agrees with itself counts the runs with two verdicts, and those whose two verdicts both pass or both do not. A claim counts as changed on a run when it held in one verdict and not in the other, and the claims are listed with the one that changed most first. The checks of the runs are asked for again once, at the end of a calibration, and never by a request for second judgings. A second judging without a verdict says why. The first answer to a second judging stays, and no second judging changes whether a run succeeded.',
    authority:
      "replay.aggregate.ts, at rejudgingRequested: 'Each run judged once is judged again, so the judge's agreement with itself is read on this replay too', and at toRejudge: 'Runs judged twice cost a judge session each.' replay.aggregate.spec.ts: 'requests nothing again of a replay that is no calibration' and 'judges the runs of an ended replay that is no calibration twice when asked, and no run twice again'.",
    limits:
      'One task replayed twice, whose runs both ended and passed their check; the judge alone is still to answer. Both verdicts of a run are on the same claims, as a second judging takes those of the first; claims that changed as often as each other may come in any order. At the end the answer on run 1 comes a second time, the other way, and Spotlight asks again. A calibration paused at its ceiling is not covered, nor are claims that do not apply. That the same judge answers both times is in replays-judged-by-one-judge, and what the station then makes of the agreement in replays-judge-reading.',
  },
  owns: [
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.rejudgingRequested',
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.recordRejudgment',
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.recordRejudgingFailure',
    'src/contexts/replays/domain/entities/replay-entry.entity.ts#ReplayEntry.rejudged',
    'src/contexts/replays/domain/entities/replay-entry.entity.ts#ReplayEntry.rejudgingFailed',
    'src/contexts/replays/domain/entities/replay-entry.entity.ts#ReplayEntry.rejudgingRequested',
    'src/contexts/replays/domain/services/claim-flips.ts#claimFlipsOf',
    'src/contexts/replays/domain/services/judge-self-agreement.ts#judgedTwiceOf',
  ],
  histories: HISTORIES,
  label: ({ calibration, first, second, steps }) =>
    `${calibration ? 'calibration' : 'plain replay'}, ${first}, then ${second}: ${steps.join('; ')}`,
  model: ({ calibration, first, second, steps }): readonly After[] => {
    // What the judge said of each run; undefined until it answered, null when it could not judge it.
    const firsts: (Held | undefined)[] = [undefined, undefined];
    const seconds: (Held | undefined)[] = [undefined, undefined];
    const asked = [0, 0];
    const checkedAgain = [0, 0];
    let stopped = false;

    const isDone = (): boolean => firsts.every((each) => each !== undefined);
    const askAgain = (): void => {
      for (const at of [0, 1]) {
        if (firsts[at] && asked[at] === 0) {
          asked[at] = 1;
        }
      }
    };
    const hear = (at: number, held: Held): void => {
      if (asked[at] === 1 && seconds[at] === undefined) {
        seconds[at] = held;
      }
    };
    const hearFirst = (at: number, held: Held): void => {
      firsts[at] = held;

      if (calibration && !stopped && isDone()) {
        askAgain();
        checkedAgain.fill(1);
      }
    };

    return steps.map((step): After => {
      switch (step) {
        case 'run 1 is judged':
          hearFirst(0, CLAIMS_HELD[first]);
          break;
        case 'run 2 is judged':
          hearFirst(1, OF_RUN_2[0]);
          break;
        case 'run 1 is judged again':
          hear(0, CLAIMS_HELD[second]);
          break;
        case 'run 2 is judged again':
          hear(1, OF_RUN_2[1]);
          break;
        case TOLD_TWICE:
          hear(0, CLAIMS_HELD[otherWay(second)]);
          break;
        case 'a person stops it':
          stopped = stopped || !isDone();
          break;
        case 'Spotlight asks for second judgings':
          if (stopped || isDone()) {
            askAgain();
          }
          break;
      }

      const pairs = [0, 1].flatMap((at) => {
        const one = firsts[at];
        const other = seconds[at];

        return one && other
          ? [{ position: at, first: one, second: other }]
          : [];
      });
      const changed = CLAIMS.map((claim, place) => ({
        claim,
        runs: pairs.filter((each) => each.first[place] !== each.second[place])
          .length,
      })).filter((each) => each.runs > 0);

      return {
        asked: [...asked],
        checkedAgain: [...checkedAgain],
        pairs,
        agreed: pairs.filter(
          (each) => passes(each.first) === passes(each.second),
        ).length,
        changedClaims: Object.fromEntries(
          changed.map((each) => [each.claim, each.runs]),
        ),
        mostFirst: changed
          .map((each) => each.runs)
          .sort((one, other) => other - one),
        unjudged: seconds.map((each) =>
          each === null ? UNJUDGED.second : null,
        ),
        leftToAsk: firsts.filter((each, at) => each && asked[at] === 0).length,
        succeeded: firsts.map((each) => passes(each ?? null)),
      };
    });
  },
  driver: noting(({ calibration, first, second, steps }: History, observe) => {
    let replay = awaitingTheJudge(calibration);
    const asked = [0, 0];
    const checkedAgain = [0, 0];
    const after: After[] = [];

    for (const step of steps) {
      switch (step) {
        case 'run 1 is judged':
          replay = judged(replay, RUNS[0], CLAIMS_HELD[first]);
          break;
        case 'run 2 is judged':
          replay = judged(replay, RUNS[1], OF_RUN_2[0]);
          break;
        case 'run 1 is judged again':
          replay = judgedAgain(replay, RUNS[0], CLAIMS_HELD[second]);
          break;
        case 'run 2 is judged again':
          replay = judgedAgain(replay, RUNS[1], OF_RUN_2[1]);
          break;
        case TOLD_TWICE:
          replay = judgedAgain(replay, RUNS[0], CLAIMS_HELD[otherWay(second)]);
          break;
        case 'a person stops it':
          if (replay.isStoppable) {
            replay = replay.stop(later(64_000), BY, 'requested');
          }
          break;
        case 'Spotlight asks for second judgings':
          if (!replay.isInProgress) {
            replay = replay.rejudgingRequested();
          }
          break;
      }

      for (const event of replay.pullEvents()) {
        if (event instanceof ReplayRejudgingRequested) {
          countOn(asked, event.run);
        }
        if (event instanceof ReplayRecheckRequested) {
          countOn(checkedAgain, event.run);
        }
      }

      const twice = replay.entries.filter((each) => each.judgeAgreed !== null);
      const flips = claimFlipsOf(replay.entries);

      after.push({
        asked: [...asked],
        checkedAgain: [...checkedAgain],
        pairs: judgedTwiceOf(replay.entries).map((each) => ({
          position: each.position,
          first: each.first.claimResults,
          second: each.second.claimResults,
        })),
        agreed: twice.filter((each) => each.judgeAgreed === true).length,
        changedClaims: Object.fromEntries(
          flips
            .map((each): [string, number] => [each.claim, each.flipped])
            .sort(
              ([one], [other]) => CLAIMS.indexOf(one) - CLAIMS.indexOf(other),
            ),
        ),
        mostFirst: flips.map((each) => each.flipped),
        unjudged: replay.entries.map(
          (each) => each.secondJudging?.unjudged ?? null,
        ),
        leftToAsk: replay.toRejudge,
        succeeded: replay.entries.map((each) => each.succeeded),
      });
    }

    observe('after each', after);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after each',
      'each run is asked about once and counted as answered',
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
      name: 'nothing is asked',
      law: 'each run is asked about once and counted as answered',
      history: { enumerated: 0 },
      corrupt: saying('after each', []),
    },
  ],
});
