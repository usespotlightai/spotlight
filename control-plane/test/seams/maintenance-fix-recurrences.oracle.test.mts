// Whether corrections open a fixed pattern again, and when it counts as resolved.
//
//   fixed on day 10, corrected on day 12                                  // → open again
//   fixed by a config change on day 10 that the station took on day 12, corrected on day 12, judged inconclusive // → stays fixing
//   fixed by a config change on day 10, corrected on day 12, judged helped // → resolved from day 42, not 40
import {
  Pattern,
  type PatternMember,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { memberOf } from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { ChangeVerdict } from '@maintenance/domain/services/config-change-verdict';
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
// When the station took a config change that did not go live as it merged.
const TAKEN_ON = 12;
const QUIET_DAYS = 30;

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
type Step = Corrected | Looked | Judged;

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

const FIXES = ['task', 'memory', 'search', 'search taken late'] as const;

type Fix = (typeof FIXES)[number];

const TYPES = {
  task: 'codebase',
  memory: 'process',
  search: 'station',
  'search taken late': 'station',
} as const;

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
    case 'search taken late':
      return waiting
        .filed({ kind: 'search' }, day(1))
        .configChangeMerged({
          pullRequest: PullRequestUrl.of(
            'https://github.com/acme/config/pull/1',
          ),
          files: null,
          mergedAt: day(FIXED_ON),
          basedOn: null,
          ...(fix === 'search'
            ? { fingerprint: null, liveSince: null }
            : { fingerprint: 'config_fix', liveSince: day(TAKEN_ON) }),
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
      'A fixed pattern opens again, once, for a correction made after its fix, resolved or not, and only keeps one made before or as it was fixed. A config change fixes from when the station took it, so a correction made between its merge and then is only kept; Spotlight counts from the merge when it does not know the config. After a merged config change of its search it leaves a correction made after to the before and after verdict: worse opens it again, helped does not, and an inconclusive one does when it was corrected since. Once judged, the next correction opens it again. It resolves 30 days after its fix, for a config change its merge, or after its last correction, whichever is later.',
    authority:
      "pattern.aggregate.spec.ts: 'only adds a correction made before its fix, and reopens for one made after', 'stays fixing for corrections made before its fix, and reopens for one made after', 'resolves after 30 quiet days of fixing', 'resolves only after 30 days without a correction, counting one its verdict left it fixing on', 'leaves a recurrence after the merge to the before/after verdict, and opens again on one that is not helped (DOP-25)', and 'keeps a correction from between the merge and the station taking the change as evidence, and opens again on one from after'.",
    limits:
      'Of the verdicts only helped, worse and inconclusive on the pattern itself are here: not no-effect, not-exercised, unmeasured or one on the station’s corrected runs, nor a change that only removed skills no run used, which is watched for harm instead. No run shows which config the station had before the change, so its config is not checked. Nothing files the pattern again once it opened. When the station took the change is known before the corrections come; a correction heard before that counts by what Spotlight knew then.',
  },
  owns: [
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.joined',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.absorbed',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.quiet',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.changeJudged',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.reopensOn',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.correctsAfterFix',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.isAfterFix',
  ],
  histories: FIXES.flatMap((fix): readonly History[] =>
    sequences<Step>(TYPES[fix] === 'station' ? CONFIG_CHANGE : ANY_FIX, 4).map(
      (steps) => ({ fix, steps }),
    ),
  ),
  label: ({ fix, steps }) => `fixed by a ${fix}: ${steps.join('; ')}`,
  resolve: (history: History) => history,
  model: ({ fix, steps }) => {
    let state: 'fixing' | 'resolved' | 'surfaced' = 'fixing';
    const worksFrom = fix === 'search taken late' ? TAKEN_ON : FIXED_ON;
    let awaitsVerdict = TYPES[fix] === 'station';
    let last = FIXED_ON;
    let corrections = 3;

    for (const step of steps) {
      if (isCorrected(step)) {
        const made = CORRECTED[step];

        corrections += 1;
        last = Math.max(last, made);
        state = made > worksFrom && !awaitsVerdict ? 'surfaced' : state;
      } else if (isLooked(step)) {
        state =
          state === 'fixing' && LOOKED[step] - last >= QUIET_DAYS
            ? 'resolved'
            : state;
      } else if (awaitsVerdict) {
        awaitsVerdict = false;
        state =
          step === 'judged worse' ||
          (step === 'judged inconclusive' && last > worksFrom)
            ? 'surfaced'
            : state;
      }
    }

    return {
      state,
      corrections,
      reopened: state === 'surfaced' ? 1 : 0,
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
