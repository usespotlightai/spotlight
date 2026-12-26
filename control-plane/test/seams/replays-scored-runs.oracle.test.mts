// Whether a replayed run counts as a success, in whatever order Spotlight hears what became of it.
//
//   the run ends; it is measured; its check passes; the judge passes it  // → a success, told once
//   its check passes; it is measured; the run ends; the judge passes it  // → the same
import { ReplayEntryConcluded } from '@replays/domain/events/replay-entry-concluded.event';
import { ReplayJudgingRequested } from '@replays/domain/events/replay-judging-requested.event';
import {
  aReplay,
  BY,
  candidateOf,
  CONCLUDING_VERDICT,
  endOf,
  FINGERPRINT,
  JUDGE,
  later,
  measuresOf,
  NOW,
  slots,
} from '@replays/domain/replays.fake-spec';
import {
  ChangeChecks,
  type StackState,
} from '@replays/domain/value-objects/change-checks.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const RUN = RunId.of('replay_run_0');

const UNFINISHED = [
  'the run fails',
  'the run fails as its runner was lost',
  'a person stops the run',
  'the run asks a person',
] as const;

const REVIEWS = [
  'its check passes',
  'its check fails',
  'its check is skipped',
  'no runner takes its check',
  'its change asks for no check',
  'it has no change to check',
] as const;

const RUNNING = ['its change is written', 'its check runs'] as const;

const ANSWERS = [
  'the judge passes it',
  'the judge does not pass it',
  'judging it fails',
] as const;

type Fact =
  | 'the run completes'
  | (typeof UNFINISHED)[number]
  | 'it is measured'
  | (typeof RUNNING)[number]
  | (typeof REVIEWS)[number]
  | (typeof ANSWERS)[number];

interface History {
  // Whether the station checks its changes.
  readonly checked: boolean;
  readonly facts: readonly Fact[];
}

const isIn = (kinds: readonly Fact[], fact: Fact): boolean =>
  kinds.includes(fact);

// The judge is asked only once the run completed and its change is there, and a check runs before it ends.
const canHappen = (facts: readonly Fact[]): boolean => {
  const placeOf = (kinds: readonly Fact[]): number =>
    facts.findIndex((each) => isIn(kinds, each));
  const answer = placeOf(ANSWERS);
  const running = placeOf(RUNNING);
  const change = placeOf([...REVIEWS, 'its check runs']);

  return (
    (running === -1 || running < placeOf(REVIEWS)) &&
    (answer === -1 ||
      (answer > placeOf(['the run completes']) && answer > change))
  );
};

const everyOrder = (facts: readonly Fact[]): (readonly Fact[])[] =>
  orders(facts).filter(
    (each) => each.length === facts.length && canHappen(each),
  );

// Each fact told a second time, at any later moment.
const toldAgain = (facts: readonly Fact[]): (readonly Fact[])[] =>
  facts.flatMap((fact, at) =>
    isIn(RUNNING, fact)
      ? []
      : facts
          .slice(at)
          .map((_, after) => [
            ...facts.slice(0, at + after + 1),
            fact,
            ...facts.slice(at + after + 1),
          ]),
  );

const STORIES: readonly (readonly Fact[])[] = [
  ...REVIEWS.flatMap((review) => [
    ...ANSWERS.flatMap((answer) =>
      [null, ...RUNNING].map((running): readonly Fact[] => [
        'the run completes',
        'it is measured',
        ...(running === null ? [] : [running]),
        review,
        answer,
      ]),
    ),
    ...UNFINISHED.map((end): readonly Fact[] => [
      end,
      'it is measured',
      review,
    ]),
  ]),
  ...UNFINISHED.map((end): readonly Fact[] => [end, 'it is measured']),
];

const HISTORIES: readonly History[] = STORIES.flatMap(everyOrder)
  .flatMap((facts) => [facts, ...toldAgain(facts)])
  .flatMap((facts) => [true, false].map((checked) => ({ checked, facts })));

const successOf = ({ checked, facts }: History): boolean | null => {
  const heard = (fact: Fact): boolean => facts.includes(fact);

  if (heard('the run fails') || heard('the run asks a person')) {
    return false;
  }
  if (!heard('the run completes') || heard('no runner takes its check')) {
    return null;
  }
  if (heard('its check fails') || heard('the judge does not pass it')) {
    return false;
  }

  const unknown =
    heard('judging it fails') ||
    heard('its check is skipped') ||
    (checked &&
      (heard('its change asks for no check') ||
        heard('it has no change to check')));

  return unknown ? null : true;
};

// How many facts are heard once each of these was.
const heardAll = (
  facts: readonly Fact[],
  groups: readonly (readonly Fact[])[],
): number =>
  Math.max(
    ...groups.map((group) => facts.findIndex((each) => isIn(group, each)) + 1),
  );

const askedAfter = (facts: readonly Fact[]): readonly number[] =>
  facts.includes('the run completes')
    ? [heardAll(facts, [['the run completes'], ['its check runs', ...REVIEWS]])]
    : [];

const toldAfter = (facts: readonly Fact[]): number =>
  heardAll(
    facts,
    facts.includes('the run completes')
      ? [['the run completes'], ['it is measured'], REVIEWS, ANSWERS]
      : [UNFINISHED, ['it is measured']],
  );

const checksOf = (state: StackState, skip: string | null = null) =>
  ChangeChecks.of([
    {
      repository: 'api',
      state,
      skip,
      failedAt: state === 'failed' ? ['npm test'] : [],
      spent: ModelSpent.of([], 0),
    },
  ]);

const PASSING = JudgeVerdict.of({
  reference: true,
  claimResults: JUDGE.claims.map(() => true),
  claims: [...JUDGE.claims],
  passThreshold: 1,
  model: 'judge/model',
  reasons: [],
  guidance: null,
});

oracleProperty({
  id: 'replays-scored-runs',
  law: {
    statement:
      'Whether a replayed run counts as a success depends only on what became of it, not on the order in which Spotlight hears it, nor on whether it hears something twice. A run that failed by its own doing, or asked a person, is no success. One that a person stopped, whose runner was lost, or whose check no runner took says nothing. A completed run is no success when its check failed or the judge did not pass it, says nothing when either is not known, and is a success otherwise. The run is told as concluded once, with that result, as soon as it ended and was measured and, where it completed, its check and the judge are done. The judge is asked once about a run that completed, as soon as its change is there, and never about another.',
    authority:
      "entry-result.ts, at changeResultOf: 'a failed check fails it whatever the judge said, and a check that never ran leaves a passed judging unscored'. failure-blame.ts: exited is the candidate's, runner-lost the infrastructure's. check-skip.ts: forWantOfARunner.",
    limits:
      'One run, replayed once, with no pattern claim to mark; what a rerun does is not covered. Its checks end once: that checks which start again, or are heard as running late, do not undo a result is in the fix "keep a run\'s checks once they ended" and the one after it, which wait on test/comparable-samples. The judge answers once, and a run ends one way: which of two different ends counts is not covered. The facts are told to the replay itself, one at a time. That a run reads the same once it is stored is in replay-entries-stored.e2e-spec.ts.',
  },
  owns: [
    'src/contexts/replays/domain/services/entry-result.ts#resultOf',
    'src/contexts/replays/domain/services/entry-result.ts#changeResultOf',
    'src/contexts/replays/domain/entities/replay-entry.entity.ts#ReplayEntry.ended',
    'src/contexts/replays/domain/entities/replay-entry.entity.ts#ReplayEntry.measured',
    'src/contexts/replays/domain/entities/replay-entry.entity.ts#ReplayEntry.reviewed',
    'src/contexts/replays/domain/entities/replay-entry.entity.ts#ReplayEntry.judged',
    'src/contexts/replays/domain/entities/replay-entry.entity.ts#ReplayEntry.scored',
    'src/contexts/replays/domain/entities/replay-entry.entity.ts#ReplayEntry.wantsJudging',
  ],
  histories: HISTORIES,
  label: ({ checked, facts }) =>
    `${checked ? 'checked' : 'unchecked'} station: ${facts.join('; ')}`,
  model: (history) => ({
    success: successOf(history),
    askedAfter: askedAfter(history.facts),
    toldAfter: toldAfter(history.facts),
  }),
  driver: noting(({ checked, facts }: History, observe) => {
    let replay = aReplay({
      count: 1,
      candidate: candidateOf(
        'searched',
        'candidate_scored',
        JUDGE,
        checked ? 'npm test' : null,
      ),
    })
      .reserving(slots(1), () => RUN, NOW)
      .confirm(RUN, FINGERPRINT, NOW);
    const asked: number[] = [];
    const told: { after: number; success: boolean | null | undefined }[] = [];

    replay.pullEvents();

    facts.forEach((fact, at) => {
      const now = later((at + 1) * 1_000);
      const review = (checks: ChangeChecks) =>
        replay.recordReview(RUN, checks, null, now);

      switch (fact) {
        case 'the run completes':
          replay = replay.recordRunEnd(RUN, endOf('completed'));
          break;
        case 'the run fails':
          replay = replay.recordRunEnd(RUN, endOf('failed'));
          break;
        case 'the run fails as its runner was lost':
          replay = replay.recordRunEnd(
            RUN,
            endOf('failed', { failure: 'runner-lost' }),
          );
          break;
        case 'a person stops the run':
          replay = replay.recordRunEnd(
            RUN,
            endOf('cancelled', { stopped: true }),
          );
          break;
        case 'the run asks a person':
          replay = replay.recordRunEnd(
            RUN,
            endOf('completed', { asked: true }),
          );
          break;
        case 'it is measured':
          replay = replay.measure(RUN, measuresOf(1), now);
          break;
        case 'its change is written':
          replay = review(checksOf('generating'));
          break;
        case 'its check runs':
          replay = review(checksOf('checking'));
          break;
        case 'its check passes':
          replay = review(checksOf('passed'));
          break;
        case 'its check fails':
          replay = review(checksOf('failed'));
          break;
        case 'its check is skipped':
          replay = review(checksOf('skipped', 'setup-failed'));
          break;
        case 'no runner takes its check':
          replay = review(checksOf('skipped', 'queue-timeout'));
          break;
        case 'its change asks for no check':
          replay = review(checksOf('unchecked'));
          break;
        case 'it has no change to check':
          replay = review(ChangeChecks.of([]));
          break;
        case 'the judge passes it':
          replay = replay.recordVerdict(RUN, PASSING, now);
          break;
        case 'the judge does not pass it':
          replay = replay.recordVerdict(RUN, CONCLUDING_VERDICT, now);
          break;
        case 'judging it fails':
          replay = replay.recordJudgingFailure(RUN, 'ungrounded', now, BY);
          break;
      }

      for (const event of replay.pullEvents()) {
        if (event instanceof ReplayJudgingRequested) {
          asked.push(at + 1);
        }
        if (event instanceof ReplayEntryConcluded) {
          told.push({
            after: at + 1,
            success: replay.outcome().entries[0]?.succeeded,
          });
        }
      }
    });

    const entry = replay.outcome().entries[0];

    observe('told', told);
    observe('success', entry.succeeded);
    observe('finished', replay.current === 'finished' && entry.concluded);
    observe('asked', asked);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'success',
      'what became of the run decides',
      seen(observations, 'success'),
      expected.success,
    ) ??
    differs('told', 'the result is told once', seen(observations, 'told'), [
      { after: expected.toldAfter, success: expected.success },
    ]) ??
    differs('finished', 'it ends', seen(observations, 'finished'), true) ??
    differs(
      'asked',
      'the judge is asked once a completed run has a change',
      seen(observations, 'asked'),
      expected.askedAfter,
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
      name: 'a result nobody can tell',
      law: 'what became of the run decides',
      history: { enumerated: 0 },
      corrupt: saying('success', undefined),
    },
    {
      name: 'the result is told twice',
      law: 'the result is told once',
      history: { enumerated: 0 },
      corrupt: saying('told', [
        { after: 4, success: true },
        { after: 4, success: true },
      ]),
    },
  ],
});
