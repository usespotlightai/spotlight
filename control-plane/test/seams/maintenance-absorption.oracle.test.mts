// Which of two patterns stays when grouping says that they name one mistake. The other one goes, so a wrong answer loses it.
//
//   both are watched                                   // → the one grouping named to keep
//   one already waits for the team, or is being fixed  // → that one
//   both are being fixed                               // → both stay
//   they are on two lines, or are one and the same     // → both stay
import {
  Pattern,
  RESOLVED_AFTER_MS,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aFiledPattern,
  aFixingPattern,
  memberOf,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import { patternAbsorptionOf } from '@maintenance/domain/services/pattern-absorption';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- Two patterns ----

const KINDS = [
  'watched',
  'waits for the team',
  'waits for the answer of a station to its search',
  'has a task that fixes it',
  'has a fix that merged',
  'the team dismissed',
  'was resolved',
  'watched on another line',
  'watched, about the text of the pull request',
  'found in how runs work',
] as const;

type Kind = (typeof KINDS)[number];

interface History {
  readonly named: Kind;
  readonly into: Kind | 'the same pattern';
}

const HISTORIES: readonly History[] = KINDS.flatMap((named) =>
  [...KINDS, 'the same pattern' as const].map((into) => ({ named, into })),
);

// ---- The model ----

const APART: ReadonlySet<string> = new Set([
  'watched on another line',
  'watched, about the text of the pull request',
]);

const STAYS: ReadonlySet<string> = new Set([
  'waits for the answer of a station to its search',
  'has a task that fixes it',
  'has a fix that merged',
  'the team dismissed',
  'was resolved',
]);

const expectedOf = ({ named, into }: History): string => {
  const usage = [named, into].includes('found in how runs work');
  const apart = (APART.has(named) || APART.has(into)) && named !== into;

  if (into === 'the same pattern' || usage || apart) {
    return 'both stay';
  }

  if (STAYS.has(named) && STAYS.has(into)) {
    return 'both stay';
  }

  if (STAYS.has(named)) {
    return 'the named one stays';
  }

  // Of two that could go, the one further along stays, else the one named to keep.
  return named === 'waits for the team' && !STAYS.has(into) && into !== named
    ? 'the named one stays'
    : 'the other one stays';
};

// ---- The driver ----

const NOW = new Date('2026-12-24T10:00:00.000Z');

const correctionPattern = (
  id: string,
  over: {
    readonly line?: string;
    readonly concerns?: 'pull-request';
    readonly corrections?: number;
  },
): Pattern =>
  Array.from({ length: (over.corrections ?? 1) - 1 }, (_, at) =>
    memberOf(`${id}_more_${at}`, `task_${at}`, NOW),
  ).reduce(
    (pattern, member) => pattern.joined(member, true),
    Pattern.ofCorrection({
      id: PatternId.of(id),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of(over.line ?? 'line_1'),
      key: `key-of-${id}`,
      summary: 'Agents polish out of order',
      type: 'station',
      concerns: over.concerns ?? 'change',
      member: memberOf(`${id}_1`, 'task_of_the_first', NOW),
      surfaces: true,
    }),
  );

const patternOf = (kind: Kind, id: string): Pattern => {
  switch (kind) {
    case 'watched':
      return correctionPattern(id, {});
    case 'waits for the team':
      return correctionPattern(id, { corrections: 3 });
    case 'waits for the answer of a station to its search':
      return correctionPattern(id, { corrections: 3 }).claimedForSearch(NOW);
    case 'has a task that fixes it':
      return aFiledPattern(id, NOW);
    case 'has a fix that merged':
      return aFixingPattern(id, NOW);
    case 'the team dismissed':
      return correctionPattern(id, { corrections: 3 }).dismissed(
        UserId.of('user_ada'),
        NOW,
      );
    case 'was resolved':
      return aFixingPattern(id, NOW).quiet(
        new Date(NOW.getTime() + RESOLVED_AFTER_MS),
      );
    case 'watched on another line':
      return correctionPattern(id, { line: 'line_2' });
    case 'watched, about the text of the pull request':
      return correctionPattern(id, { concerns: 'pull-request' });
    case 'found in how runs work':
      return Pattern.ofFinding({
        id: PatternId.of(id),
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        lineId: LineId.of('line_1'),
        finding: UsageFinding.found({
          detector: 'context-pressure',
          stationId: StationId.of('station_build'),
          subject: null,
          summary: 'Runs fill their context window',
          proposal: null,
          measure: { value: 5, threshold: 3, unit: 'runs', currency: null },
          runs: 5,
          tasks: 5,
          from: NOW,
          to: NOW,
          agentFingerprint: null,
          facts: [],
          examples: [],
          namedTasks: [],
        }),
        now: NOW,
        surfaces: true,
      });
  }
};

const outcomeOf = ({ named, into }: History): string => {
  const one = patternOf(named, 'pattern_1');
  const other =
    into === 'the same pattern' ? one : patternOf(into, 'pattern_2');
  const absorption = patternAbsorptionOf(one, other);

  if (absorption === null) {
    return 'both stay';
  }

  const { kept, absorbed } = absorption;

  if (kept === one && absorbed === other) {
    return 'the named one stays';
  }

  return kept === other && absorbed === one
    ? 'the other one stays'
    : 'one of them is lost';
};

oracleProperty({
  id: 'maintenance-absorption',
  law: {
    statement:
      'When grouping names one pattern as the same mistake as another, one of them goes into the other. One that is searched for, being fixed, dismissed or resolved always stays, and when both are, neither goes. Of two others the one that waits for the team stays before one that is only watched, else the one grouping named to keep. Nothing goes into itself, or between two lines, between a pattern about the change and one about the text of the pull request, or into or out of a pattern found in how runs work.',
    authority:
      "pattern-absorption.spec.ts: 'keeps the one the grouping named to keep when both are still watching', 'keeps the one already filed, whichever way the grouping named them', 'keeps the one the grouping named to keep when both are surfaced', 'absorbs nothing when both already went past waiting for the team', 'absorbs nothing across lines, or a pattern into itself' and 'absorbs nothing between a pattern about the change and one about the pull request’s text (R8-22b)'. That one waiting for the team stays before a watched one is the code’s own.",
    limits:
      'What the pattern that stays takes over from the other one is in the unit tests of the pattern.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/pattern-absorption.ts#patternAbsorptionOf',
    'src/contexts/maintenance/domain/services/pattern-absorption.ts#furtherAlong',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.absorbable',
  ],
  histories: HISTORIES,
  label: ({ named, into }) => `one that ${named}, named as one that ${into}`,
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('outcome', outcomeOf(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'which of the two stays',
      seen(observations, 'outcome'),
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
      name: 'a pattern is lost',
      law: 'which of the two stays',
      history: { enumerated: 0 },
      corrupt: saying('outcome', 'one of them is lost'),
    },
  ],
});
