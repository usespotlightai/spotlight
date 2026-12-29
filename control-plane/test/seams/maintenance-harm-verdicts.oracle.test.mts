// What Spotlight says of a merged config change whose pattern it cannot count on each run: whether the station got worse.
//
//   Insights measured more follow-ups per run     // → harm, naming that measure
//   Insights measured only longer runs            // → cannot tell
//   Insights measured the harm measures no worse  // → no harm
//   no run took the change in four weeks          // → nothing tried it
import {
  changeOutcomeOf,
  harmVerdictOf,
  type StationOutcome,
} from '@maintenance/domain/services/config-change-verdict';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- What Insights says of the station ----

const FOLLOW_UPS = 'follow-ups-per-run';
const SENT_BACK = 'sent-back-or-held-rate';
const RUN_TIME = 'run-time';
const COST = 'cost-per-successful-run';

const MEASURES = [
  { measure: RUN_TIME, runsBefore: 3, runsAfter: 2 },
  { measure: FOLLOW_UPS, runsBefore: 40, runsAfter: 15 },
  { measure: SENT_BACK, runsBefore: 25, runsAfter: 22 },
  { measure: COST, runsBefore: 5, runsAfter: 60 },
] as const;

const READINGS = ['not compared', 'worse', 'no worse'] as const;

type Reading = (typeof READINGS)[number];

const readingsOf = (left: number): (readonly Reading[])[] =>
  left === 0
    ? [[]]
    : readingsOf(left - 1).flatMap((rest) =>
        READINGS.map((each) => [...rest, each]),
      );

interface History {
  readonly said: 'unseen' | 'measuring' | 'uncompared' | readonly Reading[];
  readonly ended: boolean;
  readonly ranAfter: boolean;
}

const HISTORIES: readonly History[] = [true, false].flatMap((ended) =>
  [true, false].flatMap((ranAfter) =>
    [
      'unseen' as const,
      'measuring' as const,
      'uncompared' as const,
      ...readingsOf(MEASURES.length),
    ].map((said) => ({ said, ended, ranAfter })),
  ),
);

interface Expected {
  readonly kind: string;
  readonly confidence: string;
  readonly outcome: string;
  readonly measured: {
    readonly worseOn: readonly string[];
    readonly runsBefore: number;
    readonly runsAfter: number;
  } | null;
}

// ---- The model ----

const CANNOT_TELL: Expected = {
  kind: 'inconclusive',
  confidence: 'low',
  outcome: 'inconclusive',
  measured: null,
};

const expectedOf = ({ said, ended, ranAfter }: History): Expected | null => {
  if (said === 'uncompared') {
    return CANNOT_TELL;
  }
  if (said === 'measuring') {
    return ended ? CANNOT_TELL : null;
  }
  if (said === 'unseen') {
    if (!ended) {
      return null;
    }

    return ranAfter
      ? CANNOT_TELL
      : { ...CANNOT_TELL, kind: 'not-exercised', outcome: 'not-exercised' };
  }

  // Only these two are harm: a person followed the run up, or sent its work back.
  const [, followUps, sentBack] = said;
  const both = { runsBefore: 25, runsAfter: 15 };
  const onlyFollowUps = { runsBefore: 40, runsAfter: 15 };
  const onlySentBack = { runsBefore: 25, runsAfter: 22 };
  const harm = (worseOn: readonly string[], runs: typeof both): Expected => ({
    kind: 'worse',
    confidence: 'medium',
    outcome: 'harm',
    measured: { worseOn, ...runs },
  });
  const noHarm = (runs: typeof both): Expected => ({
    kind: 'inconclusive',
    confidence: 'low',
    outcome: 'no-harm',
    measured: { worseOn: [], ...runs },
  });

  if (followUps === 'worse') {
    return sentBack === 'worse'
      ? harm([FOLLOW_UPS, SENT_BACK], both)
      : harm([FOLLOW_UPS], onlyFollowUps);
  }
  if (sentBack === 'worse') {
    return harm([SENT_BACK], onlySentBack);
  }
  if (followUps === 'no worse') {
    return noHarm(sentBack === 'no worse' ? both : onlyFollowUps);
  }

  return sentBack === 'no worse' ? noHarm(onlySentBack) : CANNOT_TELL;
};

// ---- The driver ----

const NOW = new Date('2026-12-24T10:00:00.000Z');

const outcomeOf = (said: History['said']): StationOutcome =>
  typeof said === 'string'
    ? { kind: said }
    : {
        kind: 'measured',
        measures: MEASURES.flatMap((each, at) =>
          said[at] === 'not compared'
            ? []
            : [{ ...each, worse: said[at] === 'worse' }],
        ),
      };

oracleProperty({
  id: 'maintenance-harm-verdicts',
  law: {
    statement:
      'For a merged config change whose pattern it cannot count on each run, Spotlight finds harm exactly when Insights measured that people followed up the station’s runs more often, or sent back or held them more often. It names only those measures, and the fewest runs that any of them read. No worse on all that was compared of the two is no harm, never that the change helped. Longer or dearer runs alone say nothing. It waits while Insights saw no run take the change or still measures; when the four weeks are over it cannot tell, or, without a run at the station since, says that nothing tried the change.',
    authority:
      "config-change-verdict.spec.ts: 'says worse when Insights measured the station worse on a harm measure, and names only those', 'suggests no revert when only run time, cost or asking a person got worse, as they move with load and the work', 'reads no worse as inconclusive, since no harm is no evidence the change helped', 'waits until the watch ends, then is inconclusive when Insights still measures', 'tells at the watch end whether a run came after a change Insights saw no run take' and 'reads a harm watch as harm, no harm, inconclusive or not exercised'.",
    limits:
      'How Insights measures is Insights’ own. Two of the measures that are no harm stand for all of them. What an older verdict on corrected runs reads as is in config-change-verdict.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/config-change-verdict.ts#harmVerdictOf',
    'src/contexts/maintenance/domain/services/config-change-verdict.ts#changeOutcomeOf',
  ],
  histories: HISTORIES,
  label: ({ said, ended, ranAfter }) =>
    `${typeof said === 'string' ? said : said.map((each, at) => `${MEASURES[at].measure} ${each}`).join(', ')}; ${ended ? 'four weeks over' : 'within four weeks'}; ${ranAfter ? 'a run since' : 'no run since'}`,
  model: expectedOf,
  driver: noting(({ said, ended, ranAfter }, observe) => {
    const verdict = harmVerdictOf(outcomeOf(said), NOW, { ended, ranAfter });

    observe(
      'said',
      verdict && {
        kind: verdict.kind,
        confidence: verdict.confidence,
        outcome: changeOutcomeOf(verdict),
        measured: verdict.measured ?? null,
      },
    );
    // It says what it read, and compared no counts of its own.
    observe(
      'rest',
      verdict && [
        verdict.counts,
        verdict.before,
        verdict.after,
        verdict.pValue,
        verdict.at.getTime(),
      ],
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'said',
      'harm only where people had to step in more often',
      seen(observations, 'said'),
      expected,
    ) ??
    differs(
      'rest',
      'what it read',
      seen(observations, 'rest'),
      expected && ['station-outcome', null, null, null, NOW.getTime()],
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
      name: 'a change no run was seen to take did harm',
      law: 'harm only where people had to step in more often',
      history: { enumerated: 0 },
      corrupt: saying('said', { kind: 'worse' }),
    },
  ],
});
