// Whether corrections open a fixed pattern again, and when it counts as resolved.
//
//   fixed on day 10, corrected on day 12                                  // → open again
//   fixed by a config change on day 10, corrected on day 12, seen taken by the station on day 12, judged inconclusive // → stays fixing
//   fixed by a config change on day 10 that Spotlight never saw the station take // → stays fixing
//   the same, judged not seen taken, its station ran without it // → back with the team, not opened again
//   fixed by a config change on day 10, corrected on day 12, judged helped // → resolved from day 42, not 40
import {
  Pattern,
  type PatternMember,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { memberOf } from '@maintenance/domain/aggregates/pattern.fake-spec';
import {
  type ChangeVerdict,
  untakenVerdictOf,
} from '@maintenance/domain/services/config-change-verdict';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const DAY_MS = 24 * 60 * 60_000;
const day = (days: number): Date =>
  new Date(Date.parse('2026-09-01T10:00:00.000Z') + days * DAY_MS);

const FIXED_ON = 10;
// When the station took a config change of a known config, which Spotlight may see late or never.
const TAKEN_ON = 12;
const QUIET_DAYS = 30;
const CHANGE = PullRequestUrl.of('https://github.com/acme/config/pull/1');

const CORRECTED = {
  'corrected on day 9': 9,
  'corrected on day 10': 10,
  'corrected on day 12': 12,
  'takes in one corrected on day 13': 13,
} as const;
const LOOKED = {
  'looked at on day 40': 40,
  'looked at on day 42': 42,
  'looked at on day 43': 43,
} as const;
const JUDGED = {
  'judged helped': 'helped',
  'judged worse': 'worse',
  'judged inconclusive': 'inconclusive',
} as const satisfies Record<string, ChangeVerdict['kind']>;

type Corrected = keyof typeof CORRECTED;
type Looked = keyof typeof LOOKED;
type Judged = keyof typeof JUDGED;
type Step =
  | Corrected
  | Looked
  | Judged
  | 'seen taken on day 12'
  | 'judged not seen taken'
  | 'its station ran without it';

const isCorrected = (step: Step): step is Corrected => step in CORRECTED;
const isLooked = (step: Step): step is Looked => step in LOOKED;

const ANY_FIX = [
  'corrected on day 9',
  'corrected on day 10',
  'corrected on day 12',
  'takes in one corrected on day 13',
  'looked at on day 40',
  'looked at on day 42',
  'looked at on day 43',
] as const satisfies readonly Step[];
const CONFIG_CHANGE = [
  ...ANY_FIX,
  'judged helped',
  'judged worse',
  'judged inconclusive',
] as const satisfies readonly Step[];

const KNOWN_CONFIG_CHANGE = [
  ...CONFIG_CHANGE,
  'seen taken on day 12',
  'judged not seen taken',
  'its station ran without it',
] as const satisfies readonly Step[];

const FIXES = [
  'task',
  'memory',
  'search of an unknown config',
  'search',
] as const;

type Fix = (typeof FIXES)[number];

const TYPES = {
  task: 'codebase',
  memory: 'process',
  search: 'station',
  'search of an unknown config': 'station',
} as const;

const STEPS: Readonly<Record<Fix, readonly Step[]>> = {
  task: ANY_FIX,
  memory: ANY_FIX,
  search: KNOWN_CONFIG_CHANGE,
  'search of an unknown config': CONFIG_CHANGE,
};

const isJudged = (step: Step): step is Judged => step in JUDGED;

// Spotlight compares a change of a known config only once it saw the station take it, and judges it not seen taken only while it did not.
const happens = (fix: Fix, steps: readonly Step[]): boolean =>
  fix !== 'search' ||
  steps.every((step, at) => {
    const taken = steps.slice(0, at).includes('seen taken on day 12');

    return isJudged(step) ? taken : step !== 'judged not seen taken' || !taken;
  });

const patternOf = (
  id: string,
  type: 'codebase' | 'process' | 'station',
  first: PatternMember,
): Pattern =>
  Pattern.ofCorrection({
    id: PatternId.of(id),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    key: `key-of-${id}`,
    summary: 'Agents polish out of order',
    type,
    member: first,
    surfaces: true,
  });

const fixedBy = (fix: Fix): Pattern => {
  const waiting = patternOf(
    'pattern_1',
    TYPES[fix],
    memberOf('c1', 'a', day(0)),
  )
    .joined(memberOf('c2', 'a', day(0)), true)
    .joined(memberOf('c3', 'b', day(0)), true);

  switch (fix) {
    case 'task':
      return waiting
        .filed({ kind: 'task', taskId: TaskId.of('task_fix') }, day(1))
        .followed([{ merged: true, closed: true }], day(FIXED_ON));
    case 'memory':
      return waiting.filed(
        { kind: 'memory', proposalId: 'proposal_1' },
        day(FIXED_ON),
      );
    case 'search':
    case 'search of an unknown config':
      return waiting
        .filed({ kind: 'search' }, day(1))
        .configChangeMerged({
          pullRequest: CHANGE,
          files: null,
          mergedAt: day(FIXED_ON),
          basedOn: null,
          fingerprint: fix === 'search' ? 'config_fix' : null,
          takenAt: null,
        })
        .stationConfigRead({ before: null, since: [] }, day(FIXED_ON));
  }
};

const stepped = (pattern: Pattern, step: Step, at: number): Pattern => {
  if (isLooked(step)) {
    return pattern.quiet(day(LOOKED[step]));
  }

  if (isCorrected(step)) {
    const member = memberOf(`later_${at}`, 'c', day(CORRECTED[step]));

    return step === 'takes in one corrected on day 13'
      ? pattern.absorbed(
          patternOf(`other_${at}`, 'codebase', member),
          member.at,
          true,
        )
      : pattern.joined(member, true);
  }

  if (step === 'seen taken on day 12') {
    return pattern.configChangeTaken(CHANGE, day(TAKEN_ON));
  }

  if (step === 'judged not seen taken') {
    return pattern.changeJudged(untakenVerdictOf('not-seen', day(38), false));
  }

  if (!isJudged(step)) {
    return pattern.changeLeftUntaken(day(39));
  }

  return pattern.changeJudged({
    kind: JUDGED[step],
    confidence: 'medium',
    before: { count: 12, runs: 40 },
    after: { count: 2, runs: 40 },
    pValue: null,
    at: day(39),
  });
};

interface History {
  readonly fix: Fix;
  readonly steps: readonly Step[];
}

oracleProperty({
  id: 'maintenance-fix-recurrences',
  law: {
    statement:
      'A fixed pattern opens again, once, for a correction made after its fix, resolved or not, and only keeps one made before or as it was fixed. A config change fixes from when the station took it, so a correction made before that is only kept, also when Spotlight sees the take after it heard of the correction, and while it saw none the pattern neither opens again nor resolves. Judged not seen taken, it goes back to the team once its station ran without the change, which is no opening again; while the station ran nothing it stays, and a take seen after that counts as one seen before, without another verdict. Spotlight counts from the merge when it does not know the config. After a merged config change of its search it leaves a correction made after to the before and after verdict: worse opens it again, helped does not, and an inconclusive one does when it was corrected since. Once judged, the next correction opens it again. It resolves 30 days after its fix, for a config change its merge or the take, or after its last correction, whichever is latest.',
    authority:
      "pattern.aggregate.spec.ts: 'only adds a correction made before its fix, and reopens for one made after', 'stays fixing for corrections made before its fix, and reopens for one made after', 'resolves after 30 quiet days of fixing', 'resolves only after 30 days without a correction, counting one its verdict left it fixing on', 'leaves a recurrence after the merge to the before/after verdict, and opens again on one that is not helped (DOP-25)', 'does not resolve by quiet days, which count from the take when it comes after the merge', 'takes a correction as evidence and not as the fix failing', 'goes back to the team, which has to apply the change, once it was judged not to be seen taken' and 'keeps a correction from between the merge and the station taking the change as evidence, and opens again on one from after'.",
    limits:
      'Of the verdicts that compared the change only helped, worse and inconclusive on the pattern itself are here, and of the others only that it was not seen taken: not no-effect, not-exercised for want of runs, unmeasured or one on the station’s corrected runs, nor a change that only removed skills no run used, which is watched for harm instead. No run shows which config the station had before the change, so its config is not checked. Nothing files the pattern again once it opened. A verdict on a change of a known config comes only after the take is seen and that it was not seen taken only before; whether the station ran is told to the pattern.',
  },
  owns: [
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.joined',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.absorbed',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.quiet',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.changeJudged',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.reopensOn',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.correctsAfterFix',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.isAfterFix',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.configChangeTaken',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.changeLeftUntaken',
  ],
  histories: FIXES.flatMap((fix): readonly History[] =>
    sequences<Step>(STEPS[fix], 4)
      .filter((steps) => happens(fix, steps))
      .map((steps) => ({ fix, steps })),
  ),
  label: ({ fix, steps }) => `fixed by a ${fix}: ${steps.join('; ')}`,
  resolve: (history: History) => history,
  model: ({ fix, steps }) => {
    let state: 'fixing' | 'resolved' | 'surfaced' = 'fixing';
    // Null until Spotlight knows that the fix is at work.
    let worksFrom = fix === 'search' ? null : FIXED_ON;
    let awaitsVerdict = TYPES[fix] === 'station';
    let notTaken = false;
    let reopened = 0;
    let last = FIXED_ON;
    let corrections = 3;

    for (const step of steps) {
      if (isCorrected(step)) {
        const made = CORRECTED[step];

        corrections += 1;
        last = Math.max(last, made);

        if (
          state !== 'surfaced' &&
          worksFrom !== null &&
          made > worksFrom &&
          !awaitsVerdict
        ) {
          state = 'surfaced';
          reopened = 1;
        }
      } else if (isLooked(step)) {
        state =
          state === 'fixing' &&
          worksFrom !== null &&
          LOOKED[step] - Math.max(worksFrom, last) >= QUIET_DAYS
            ? 'resolved'
            : state;
      } else if (step === 'seen taken on day 12') {
        if (
          state !== 'surfaced' &&
          worksFrom === null &&
          !awaitsVerdict &&
          last > TAKEN_ON
        ) {
          state = 'surfaced';
          reopened = 1;
        }

        worksFrom = TAKEN_ON;
      } else if (step === 'judged not seen taken') {
        notTaken ||= awaitsVerdict;
        awaitsVerdict = false;
      } else if (step === 'its station ran without it') {
        state =
          state === 'fixing' && notTaken && worksFrom === null
            ? 'surfaced'
            : state;
      } else if (awaitsVerdict) {
        awaitsVerdict = false;

        if (
          state !== 'surfaced' &&
          (step === 'judged worse' ||
            (step === 'judged inconclusive' &&
              worksFrom !== null &&
              last > worksFrom))
        ) {
          state = 'surfaced';
          reopened = 1;
        }
      }
    }

    return {
      state,
      corrections,
      reopened,
      goesSomewhere: state !== 'surfaced',
    };
  },
  driver: noting(({ fix, steps }, observe) => {
    const fixed = fixedBy(fix);

    fixed.pullEvents();

    const pattern = steps.reduce(stepped, fixed);

    observe('pattern', {
      state: pattern.state,
      corrections: pattern.members.length,
      reopened: pattern
        .pullEvents()
        .filter((each) => each.kind === 'pattern.reopened').length,
      goesSomewhere: pattern.route !== null,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'pattern',
      'open again only for a correction after its fix',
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
      law: 'open again only for a correction after its fix',
      history: { enumerated: 0 },
      corrupt: saying('pattern', 'surfaced'),
    },
  ],
});
