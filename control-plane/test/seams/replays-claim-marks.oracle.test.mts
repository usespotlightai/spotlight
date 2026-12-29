// Whether a replayed run shows the mistake its search is against, however judging the run goes and in whatever order the judge answers.
//
//   the judge marks the claim as missed; judging the run fails  // → the run shows the mistake
//   judging the run fails; the judge marks the claim as missed  // → the same, once the mark is in
import {
  changeJudgingRequestsFor,
  InMemoryChangeJudgings,
} from '@replays/application/services/judgings.fake-spec';
import { RecordReplayVerdict } from '@replays/application/services/record-replay-verdict.service';
import {
  CLOCK,
  InMemoryReplays,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { RequestReplayJudging } from '@replays/application/services/request-replay-judging.service';
import { ReplayJudgingRequested } from '@replays/domain/events/replay-judging-requested.event';
import {
  aReplay,
  aSet,
  candidateOf,
  CONCLUDING_CHECKS,
  endOf,
  FINGERPRINT,
  JUDGE,
  later,
  measuresOf,
  NOW,
  SEARCH_ID,
  slots,
} from '@replays/domain/replays.fake-spec';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import {
  type ClaimMarks,
  type JudgingAttempt,
} from '@replays/domain/value-objects/judging-attempt';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const CLAIM = 'The run does the work without the mistake people corrected.';
const RUN = RunId.of('replay_run_0');

const JUDGINGS = [
  'judging the run passes it',
  'judging the run does not pass it',
  'judging the run fails',
  'judging the run fails, as the judge has no credits',
] as const;

const MARKS = ['is met', 'is missed', 'does not apply', 'fails'] as const;

type Mark = (typeof MARKS)[number];

type Answer =
  | { readonly of: 'the run'; readonly said: (typeof JUDGINGS)[number] }
  | { readonly of: 'mark 1' | 'mark 2'; readonly said: Mark };

interface History {
  readonly marks: ClaimMarks;
  // The judge is asked nothing when no accepted change is there to compare the run with.
  readonly asked: boolean;
  readonly answers: readonly Answer[];
}

interface After {
  readonly waits: boolean;
  readonly shows: boolean | null;
}

const ATTEMPT: Readonly<Record<Answer['of'], JudgingAttempt>> = {
  'the run': 1,
  'mark 1': 3,
  'mark 2': 4,
};

const verdictOf = (
  claims: readonly string[],
  met: boolean,
  inapplicable = false,
): JudgeVerdict =>
  JudgeVerdict.of({
    reference: true,
    claimResults: claims.map(() => met),
    claims: [...claims],
    inapplicable: inapplicable ? [0] : [],
    passThreshold: 1,
    model: 'judge/model',
    reasons: [],
    guidance: null,
  });

const answersOf = (marks: ClaimMarks): (readonly Answer[])[] =>
  JUDGINGS.flatMap((judging) =>
    MARKS.flatMap((first) =>
      (marks === 1 ? [null] : MARKS).map((second): readonly Answer[] => [
        { of: 'the run', said: judging },
        { of: 'mark 1', said: first },
        ...(second === null ? [] : [{ of: 'mark 2' as const, said: second }]),
      ]),
    ),
  );

// Every order in which some or all of the answers arrive, and each of those with one answer told again at its end.
const HISTORIES: readonly History[] = ([1, 2] as const).flatMap((marks) => [
  { marks, asked: false, answers: [] },
  ...[
    ...new Map(
      answersOf(marks)
        .flatMap((answers) => orders(answers))
        .flatMap((told) => [told, ...told.map((again) => [...told, again])])
        .map((answers) => [JSON.stringify(answers), answers] as const),
    ).values(),
  ].map((answers): History => ({ marks, asked: true, answers })),
]);

const readBy = (said: readonly (Mark | null)[]): boolean | null => {
  if (said.some((each) => each === null || each === 'fails')) {
    return null;
  }

  const missed = said.filter((each) => each === 'is missed').length;

  return missed === 0 ? false : missed === said.length ? true : null;
};

oracleProperty({
  id: 'replays-claim-marks',
  law: {
    statement:
      'In a search against a mistake people keep correcting, the judge also marks each replayed run on a claim about that mistake, once, or twice in an older search. The run shows the mistake when every mark finds the claim missed, and does not when every mark finds it met or not to apply. It tells nothing while a mark is due, when one failed, or when two disagree. Whether judging the run itself passed, did not or failed changes none of this, and neither does the order of the answers or one that is told twice. The run is waited for until its judging and each mark answered or failed. When the judge is asked nothing about the run, nothing is waited for and it tells nothing.',
    authority:
      "replay-entry.entity.ts, at claimShown: 'the judge failed the claim in its mark, or in both of a search's that asked two.' record-search-progress.service.ts, at patternReadOf: 'A judged claim waits for the marks of every run that ended'. That a mark counts whether or not judging the run failed, and that one still due is then waited for, is a product decision of December 2026. That nothing is waited for when the judge was asked nothing is the code's own.",
    limits:
      'One run in a search of its own, whose checks passed. Each answer is final: a second, different answer to the same mark is not covered. That a replay at its ceiling starts no more marks is in judged-ceilings.service.spec.ts. A judge that is gone, for which a mark is held as every judging is, is not covered. A mark that ends because the judge changed counts as one that failed; that it ends is in replays-judged-by-one-judge. What a search does with runs that show the mistake is not read here.',
  },
  owns: [
    'src/contexts/replays/domain/entities/replay-entry.entity.ts#ReplayEntry.claimShown',
    'src/contexts/replays/domain/entities/replay-entry.entity.ts#ReplayEntry.claimMarking',
    'src/contexts/replays/domain/entities/replay-entry.entity.ts#ReplayEntry.claimMarked',
    'src/contexts/replays/domain/entities/replay-entry.entity.ts#ReplayEntry.claimMarkFailed',
    'src/contexts/replays/domain/entities/replay-entry.entity.ts#ReplayEntry.judgingFailed',
    'src/contexts/replays/domain/entities/replay-entry.entity.ts#ReplayEntry.judgingNotAsked',
    'src/contexts/replays/application/services/request-replay-judging.service.ts#RequestReplayJudging.requested',
  ],
  histories: HISTORIES,
  label: ({ marks, asked, answers }) =>
    `${marks === 1 ? 'one mark' : 'two marks'}${asked ? '' : ', the judge is asked nothing'}: ${answers.map((each) => `${each.of}: ${each.said}`).join('; ') || 'no answer'}`,
  model: ({ marks, asked, answers }): readonly After[] => {
    if (!asked) {
      return [{ waits: false, shows: null }];
    }

    return Array.from({ length: answers.length + 1 }, (_, told): After => {
      const known = answers.slice(0, told);
      const markOf = (of: Answer['of']): Mark | null => {
        const found = known.find((each) => each.of === of);

        return found && found.of !== 'the run' ? found.said : null;
      };
      const said =
        marks === 1 ? [markOf('mark 1')] : [markOf('mark 1'), markOf('mark 2')];

      return {
        waits:
          !known.some((each) => each.of === 'the run') ||
          said.some((each) => each === null),
        shows: readBy(said),
      };
    });
  },
  driver: noting(async ({ marks, asked, answers }: History, observe) => {
    const memory = new InMemoryReplays();
    const candidate = candidateOf('searched', 'candidate_judged', JUDGE);
    const replay = aReplay({
      count: 1,
      candidate,
      searchId: SEARCH_ID,
      patternClaim: CLAIM,
      claimMarks: marks,
    })
      .reserving(slots(1), () => RUN, NOW)
      .confirm(RUN, FINGERPRINT, NOW)
      .recordRunEnd(RUN, endOf('completed'))
      .measure(RUN, measuresOf(1), later(1_000))
      .recordReview(RUN, CONCLUDING_CHECKS, null, later(2_000));

    await memory.candidateRepository.add(candidate);
    await memory.setRepository.add(aSet(asked ? 1 : 0));
    await memory.replayRepository.add(replay);

    const wanted = memory.events.find(
      (each) => each instanceof ReplayJudgingRequested,
    );

    if (!wanted) {
      throw new Error('The run was not asked to be judged');
    }

    await new RequestReplayJudging(
      memory.replayRepository,
      memory.candidateRepository,
      memory.setRepository,
      changeJudgingRequestsFor(new InMemoryChangeJudgings()),
      TRANSACTION,
      CLOCK,
    ).requested(wanted);

    const verdicts = new RecordReplayVerdict(
      memory.replayRepository,
      TRANSACTION,
      CLOCK,
    );
    const after: After[] = [];
    const look = (): void => {
      const entry = memory.replays.get('replay_1')?.outcome().entries[0];

      after.push({
        waits: entry?.concluded !== true,
        shows: entry?.claimShown ?? null,
      });
    };

    look();

    for (const each of answers) {
      const attempt = ATTEMPT[each.of];

      switch (each.said) {
        case 'judging the run passes it':
        case 'judging the run does not pass it':
          await verdicts.changeJudged(
            attempt,
            RUN,
            verdictOf(JUDGE.claims, each.said === 'judging the run passes it'),
          );
          break;
        case 'is met':
        case 'is missed':
        case 'does not apply':
          await verdicts.changeJudged(
            attempt,
            RUN,
            verdictOf(
              [CLAIM],
              each.said === 'is met',
              each.said === 'does not apply',
            ),
          );
          break;
        case 'judging the run fails':
        case 'fails':
          await verdicts.changeJudgingFailed(attempt, RUN, 'ungrounded');
          break;
        case 'judging the run fails, as the judge has no credits':
          await verdicts.changeJudgingFailed(
            attempt,
            RUN,
            'insufficient-credits',
          );
          break;
      }
      look();
    }

    observe('after', after);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after',
      'the marks alone say whether it shows the mistake',
      seen(observations, 'after'),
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
      name: 'the run is waited for though nothing was asked',
      law: 'the marks alone say whether it shows the mistake',
      history: { enumerated: 0 },
      corrupt: saying('after', [{ waits: true, shows: null }]),
    },
  ],
});
