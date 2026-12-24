// Whether the runs of a station open a pattern found in them again after its fix resolved it.
//
//   merged on day 10, taken by the station on day 13; runs from day 12 on show it // → stays resolved
//   the same; runs from day 14 on show it                                       // → open again
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { aToolCallPattern } from '@maintenance/domain/aggregates/usage-pattern.fake-spec';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const HOUR_MS = 60 * 60_000;
const day = (days: number): Date =>
  new Date(Date.parse('2026-09-01T10:00:00.000Z') + days * 24 * HOUR_MS);

const MERGED_ON = 10;
const NOW = day(30);
const CHANGE = PullRequestUrl.of('https://github.com/acme/config/pull/1');

const SHOWN = {
  'runs from day 9 show it': 9,
  'runs from day 10 show it': 10,
  'runs from day 12 show it': 12,
  'runs from day 13 show it': 13,
  'runs from day 14 show it': 14,
  'runs from day 16 show it': 16,
} as const;
const TAKEN = {
  'taken by the station on day 13': 13,
  'taken by the station on day 15': 15,
} as const;

type Shown = keyof typeof SHOWN;
type Taken = keyof typeof TAKEN;
type Step = Shown | Taken | 'judged' | 'settled';

const isShown = (step: Step): step is Shown => step in SHOWN;
const isTaken = (step: Step): step is Taken => step in TAKEN;

const STEPS = [
  'runs from day 9 show it',
  'runs from day 10 show it',
  'runs from day 12 show it',
  'runs from day 13 show it',
  'runs from day 14 show it',
  'runs from day 16 show it',
  'taken by the station on day 13',
  'taken by the station on day 15',
  'judged',
  'settled',
] as const satisfies readonly Step[];

const FIXES = {
  'a task': { search: false, fingerprint: null },
  'a config change': { search: true, fingerprint: 'config_new' },
  'a config change of an unknown config': { search: true, fingerprint: null },
} as const;
const FIX_NAMES = [
  'a task',
  'a config change',
  'a config change of an unknown config',
] as const satisfies readonly (keyof typeof FIXES)[];

type Fix = (typeof FIX_NAMES)[number];

// The first run of what it found began an hour before `at`.
const foundIn = (from: Date, search: boolean): Pattern =>
  aToolCallPattern({
    id: 'pattern_1',
    detector: 'failing-tool-call',
    command: 'docs-lint',
    tasks: ['a', 'b', 'c'],
    at: new Date(from.getTime() + HOUR_MS),
    ...(search ? { promptAsks: 'Run docs-lint first.' } : {}),
  });

const findingFrom = (from: Date, search: boolean): UsageFinding => {
  const { evidence } = foundIn(from, search);

  if (evidence.source !== 'usage') {
    throw new Error('a pattern of tool calls comes from usage');
  }

  return evidence.finding;
};

const fixedBy = (fix: Fix): Pattern => {
  const { search, fingerprint } = FIXES[fix];
  const waiting = foundIn(day(0), search);

  return search
    ? waiting.filed({ kind: 'search' }, day(1)).configChangeMerged({
        pullRequest: CHANGE,
        files: null,
        mergedAt: day(MERGED_ON),
        basedOn: 'config_found',
        fingerprint,
        liveSince: day(MERGED_ON),
      })
    : waiting
        .filed({ kind: 'task', taskId: TaskId.of('task_fix') }, day(1))
        .followed([{ merged: true, closed: true }], day(MERGED_ON));
};

const stepped =
  (fix: Fix) =>
  (pattern: Pattern, step: Step): Pattern => {
    if (isShown(step)) {
      return pattern.measured(
        findingFrom(day(SHOWN[step]), FIXES[fix].search),
        NOW,
        true,
      );
    }

    if (isTaken(step)) {
      return pattern.configChangeLive(CHANGE, day(TAKEN[step]));
    }

    if (step === 'settled') {
      return pattern.state === 'fixing'
        ? pattern.settledBy({ kind: 'under' }, NOW)
        : pattern;
    }

    return pattern.changeJudged({
      kind: 'helped',
      confidence: 'medium',
      before: { count: 30, runs: 40 },
      after: { count: 2, runs: 40 },
      pValue: null,
      at: NOW,
    });
  };

interface History {
  readonly fix: Fix;
  readonly steps: readonly Step[];
}

oracleProperty({
  id: 'maintenance-fixes-measured',
  law: {
    statement:
      'A pattern found in the runs that its fix resolved opens again only when every run that shows it began after the fix. A config change is a fix only once the station took it, so runs from between its merge and then never open it again; Spotlight counts from the merge when it does not know the config. While its config change has no verdict, no run opens it again, and a finding never opens one that is still being fixed.',
    authority:
      "pattern.aggregate.spec.ts: 'opens again once resolved only for a finding on runs after its fix', 'never opens again once resolved on runs from between the merge of its search’s change and the station taking it', 'waits for its change’s verdict once resolved too, then opens again on a finding after its fix (DOP-25)' and 'counts its fix’s runs from when Spotlight saw the station take the change, on its own clock, and only for the change it merged (R11-P1-73)'.",
    limits:
      'Only a pattern whose signal can be counted on each run: another is watched for harm at the station instead, and does not wait for the verdict. Of the verdicts only helped is here, and settling over its threshold is not. Which runs a detector reads is in its own oracle. A rollback of the change after it was taken is not here.',
  },
  owns: [
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.measured',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.measuresAfterFix',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.isAfterFix',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.configChangeLive',
  ],
  histories: FIX_NAMES.flatMap((fix): readonly History[] =>
    sequences<Step>(STEPS, fix === 'a config change' ? 4 : 3).map((steps) => ({
      fix,
      steps,
    })),
  ),
  label: ({ fix, steps }) => `fixed by ${fix}: ${steps.join('; ')}`,
  resolve: (history: History) => history,
  model: ({ fix, steps }) => {
    let state: 'fixing' | 'resolved' | 'surfaced' = 'fixing';
    let worksFrom = MERGED_ON;
    let awaitsVerdict = fix !== 'a task';
    let reopened = 0;

    for (const step of steps) {
      if (isTaken(step)) {
        worksFrom = fix === 'a config change' ? TAKEN[step] : worksFrom;
      } else if (step === 'judged') {
        awaitsVerdict = false;
      } else if (step === 'settled') {
        state = state === 'fixing' ? 'resolved' : state;
      } else if (
        state === 'resolved' &&
        !awaitsVerdict &&
        SHOWN[step] > worksFrom
      ) {
        state = 'surfaced';
        reopened += 1;
      }
    }

    return { state, reopened };
  },
  driver: noting(({ fix, steps }, observe) => {
    const fixed = fixedBy(fix);

    fixed.pullEvents();

    const pattern = steps.reduce(stepped(fix), fixed);

    observe('pattern', {
      state: pattern.state,
      reopened: pattern
        .pullEvents()
        .filter((each) => each.kind === 'pattern.reopened').length,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'pattern',
      'open again only on runs after its fix',
      seen(observations, 'pattern'),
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
      name: 'it opens again for nothing',
      law: 'open again only on runs after its fix',
      history: { enumerated: 0 },
      corrupt: saying('pattern', { state: 'surfaced', reopened: 1 }),
    },
  ],
});
