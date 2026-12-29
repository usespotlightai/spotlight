// What became of a run, told in three ways: its resolution, its disposition and whether its station succeeded.
//
//   completed, sent back            // → sent back, and its station failed
//   failed, accepted                // → failed: nobody can accept work a run did not leave
//   completed, merged, passed on    // → moved on, though people accepted it
import {
  type ClassifiedRun,
  dispositionOf,
  resolutionOf,
  stationVerdictOf,
} from '@insights/domain/services/run-classification';
import {
  DECIDING_ACTIONS,
  type DecidingActionKind,
  PersonAction,
} from '@insights/domain/value-objects/person-action.vo';
import {
  RUN_ENDINGS,
  type RunEnding,
} from '@insights/domain/value-objects/run-ending';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const FLAGS = [
  'merged',
  'followed',
  'cause outside',
  'corrected',
  'asked',
  'answered',
  'approval answered',
  'passed on',
] as const;

type Flag = (typeof FLAGS)[number];

interface Run {
  readonly ending: RunEnding;
  readonly action: DecidingActionKind | null;
  readonly flags: readonly Flag[];
}

const subsets = <T,>(items: readonly T[]): (readonly T[])[] =>
  items.reduce<(readonly T[])[]>(
    (all, item) => [...all, ...all.map((each) => [...each, item])],
    [[]],
  );

const RUNS: readonly Run[] = RUN_ENDINGS.flatMap((ending) =>
  [null, ...DECIDING_ACTIONS].flatMap((action) =>
    subsets(FLAGS).map((flags) => ({ ending, action, flags })),
  ),
);

type Said = 'passed' | 'failed' | 'merged' | null;

// What people said of the work. Only work that a run left can pass, and a merge speaks for the last run there.
const saidOf = ({ ending, action, flags }: Run): Said => {
  if (action === 'sent-back' || action === 'held-as-wrong') {
    return 'failed';
  }
  if (action === 'accepted') {
    return ending === 'completed' || ending === 'stopped' ? 'passed' : null;
  }

  return ending === 'completed' &&
    flags.includes('merged') &&
    !flags.includes('followed')
    ? 'merged'
    : null;
};

const expectedOf = (run: Run) => {
  const { ending, action, flags } = run;
  const said = saidOf(run);
  const has = (flag: Flag) => flags.includes(flag);
  const movedOn = has('passed on') || action === 'started';
  const left = ending === 'completed' || ending === 'stopped';
  const waited = has('asked') || has('answered') || has('approval answered');
  const unsaid = ending === 'failed' ? 'failed' : null;

  const resolution =
    said === 'failed'
      ? 'sent-back'
      : said === 'passed' || (said === 'merged' && !movedOn)
        ? 'accepted'
        : (unsaid ??
          (ending === 'completed' && movedOn ? 'moved-on' : 'other'));

  return {
    resolution,
    disposition:
      said === 'failed'
        ? 'sent-back'
        : said !== null
          ? 'accepted'
          : (unsaid ?? (waited ? 'asked' : 'other')),
    succeeded:
      has('corrected') && left
        ? false
        : said === 'failed'
          ? has('cause outside')
          : said !== null
            ? true
            : resolution === 'moved-on'
              ? !has('followed') || has('cause outside')
              : null,
  };
};

oracleProperty({
  id: 'insights-run-verdicts',
  law: {
    statement:
      'People decide first: work they sent back or held is sent back, however the run ended, and work they accepted or merged is accepted if the run left any. A merge accepts only the last completed run at its station, and one that moved on stays moved on. A station succeeds when its work was kept or moved on without coming back, and fails when it came back or was corrected, unless the cause was outside it.',
    authority:
      "run-classification.spec.ts: 'gives a run its resolution', 'shows a run as accepted only where people passed it', 'shows a run as sent back exactly where people failed it', 'never passes a run that failed', and 'stationVerdictOf (R11-P3-24)'. run-tally.spec.ts: 'gives each run one resolution, from people’s verdict first'.",
    limits:
      'Not how each piece of evidence is worked out, such as whether a later run followed.',
  },
  owns: [
    'src/contexts/insights/domain/services/run-classification.ts#resolutionOf',
    'src/contexts/insights/domain/services/run-classification.ts#dispositionOf',
    'src/contexts/insights/domain/services/run-classification.ts#stationVerdictOf',
    'src/contexts/insights/domain/services/run-classification.ts#movesOn',
    'src/contexts/insights/domain/value-objects/human-label.vo.ts#HumanLabel.of',
    'src/contexts/insights/domain/value-objects/run-ending.ts#leftWork',
  ],
  histories: RUNS,
  label: ({ ending, action, flags }) =>
    [ending, action ?? 'nobody decided', ...flags].join(', '),
  resolve: (run) => run,
  model: expectedOf,
  driver: noting(({ ending, action, flags }, observe) => {
    const classified: ClassifiedRun = {
      ending,
      decidingAction:
        action &&
        PersonAction.of(
          action,
          new Date(Date.UTC(2026, 8, 30)),
          UserId.of('user_ada'),
        ),
      taskMerged: flags.includes('merged'),
      followed: flags.includes('followed'),
      sentBackOutside: flags.includes('cause outside'),
      corrected: flags.includes('corrected'),
      asked: flags.includes('asked'),
      answered: flags.includes('answered'),
      approvalAnswered: flags.includes('approval answered'),
      passed: flags.includes('passed on'),
    };

    observe('verdicts', {
      resolution: resolutionOf(classified),
      disposition: dispositionOf(classified),
      succeeded: stationVerdictOf(classified),
    });
  }),
  check: (_run, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'verdicts',
      'people decide first',
      seen(observations, 'verdicts'),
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
      name: 'nothing is told',
      law: 'people decide first',
      history: { enumerated: 1 },
      corrupt: saying('verdicts', null),
    },
  ],
});
