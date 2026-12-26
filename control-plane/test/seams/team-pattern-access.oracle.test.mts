// Who may change what a team learned from its runs, by every way in, each time they ask.
//
//   a member of the team dismisses a pattern    // → dismissed, in their name
//   they are taken off the team, and dismiss another    // → told who can, and nothing changes
//   an admin who is not on the team retracts a correction    // → retracted, in their name
//   a member of another team asks for a sweep    // → told who can
//   a review is dismissed on GitHub    // → its correction is retracted, whoever is on the team
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { type Place, PLACES, placeText } from './team-money-ways-in';
import {
  ANN,
  BY_ITSELF,
  CHANGES,
  type Outcome,
  PAT,
  READS,
  TeamLearning,
  type Through,
  type Way,
  WAYS,
} from './team-pattern-changes';

interface History {
  readonly way: Way;
  readonly through: Through;
  // Where the person stands when they first ask, and when they ask again.
  readonly first: Place;
  readonly later: Place;
}

const THROUGH: readonly Through[] = ['its team', 'the other team'];

const HISTORIES: readonly History[] = WAYS.flatMap((way) =>
  THROUGH.flatMap((through) =>
    PLACES.flatMap((first) =>
      PLACES.map((later): History => ({ way, through, first, later })),
    ),
  ),
);

const isOneOf = (ways: readonly Way[], way: Way): boolean => ways.includes(way);

// ---- The rule ----

const reads = (place: Place): boolean => place !== null && !place.suspended;

const acts = (place: Place): boolean =>
  reads(place) && (place?.onTeam === true || place?.role !== 'member');

const DOES: Readonly<Record<Way, readonly string[]>> = {
  'dismisses a pattern that waits': [`waiting is dismissed by ${PAT}`],
  'dismisses a pattern with a task': [
    `filed is dismissed by ${PAT}`,
    'fix_filed is told',
  ],
  'unlinks a pattern': ['linked is surfaced'],
  'retracts a correction': [
    `the correction is retracted, last retracted by ${PAT}`,
  ],
  // Who retracted it stays on record after the undo.
  'restores a correction': [
    `the correction is counted, last retracted by ${ANN}`,
  ],
  'asks for a sweep': ['the sweep is due 2026-12-26T09:00:00.000Z'],
  'reads whether they may change a pattern': [],
  'reads whether they may change a pattern from the runs': [],
  'reads whether they may change the pattern of a task': [],
  'reads whether they may retract a correction': [],
  'has the operator sweep the line': [
    'the sweep is due 2026-12-26T09:00:00.000Z',
  ],
  'has a review dismissed on GitHub': [
    'the correction is retracted, last retracted by nobody',
  ],
};

const expectedOf = (way: Way, through: Through, place: Place): Outcome => {
  if (isOneOf(BY_ITSELF, way)) {
    return { answer: 'goes', changed: DOES[way] };
  }

  // Another team has no such pattern, and those who cannot open the workspace are not told that there is one.
  if (through === 'the other team' || !reads(place)) {
    return { answer: 'not found', changed: [] };
  }

  return acts(place)
    ? { answer: 'goes', changed: DOES[way] }
    : { answer: 'told who can', changed: [] };
};

oracleProperty({
  id: 'team-pattern-access',
  law: {
    statement: `Who may file a team’s patterns may also dismiss and unlink them, retract and restore its corrections, and ask for a sweep of its lines, and nobody else may: an active member of the team, or an active owner or admin of its workspace. It is asked each time, of the person who asks, about the team that the pattern, the correction or the line belongs to. Others who read the workspace still see them (${READS.length} reads), are told beforehand that they may not change them, and change nothing with any of the ${CHANGES.length} requests. What Spotlight or the operator does without a person asks for nobody’s place.`,
    authority:
      "team-patterns.service.spec.ts: 'is not given to a reader to %s, who is told who can'. retract-correction.handler.spec.ts: 'changes nothing for a person who only reads the workspace, and says who can'. sweep-line-usage.handler.spec.ts: 'sweeps nothing for a person who only reads the workspace, and says who can', 'sweeps any line for the operator of the deployment, and says when it knows none'.",
    limits:
      "One person, two teams of one workspace, three patterns, one correction, one line and two requests. The person’s place is set in the stored workspace, not through the requests that change it. The services stay the same from one request to the next, and what is stored is put back. The sweep is made due, not run. Filing is in team-spending-access. API tokens cannot reach these ways in, and are left out; workspace-access.service.spec.ts holds the rule for them: 'is a token with the scopes %j: %s'.",
  },
  owns: [
    'src/contexts/identity/application/services/workspace-access.service.ts#WorkspaceAccess.actorOnTeam',
    'src/contexts/maintenance/infrastructure/acl/people.adapter.ts#People.mayAct',
    'src/contexts/maintenance/application/services/maintenance-access.service.ts#MaintenanceAccess.demand',
    'src/contexts/maintenance/application/services/team-patterns.service.ts#TeamPatterns.toChange',
    'src/contexts/maintenance/application/services/team-corrections.service.ts#TeamCorrections.toChange',
    'src/contexts/maintenance/application/commands/handlers/dismiss-pattern.handler.ts#DismissPatternHandler.execute',
    'src/contexts/maintenance/application/commands/handlers/unlink-pattern.handler.ts#UnlinkPatternHandler.execute',
    'src/contexts/maintenance/application/commands/handlers/retract-correction.handler.ts#RetractCorrectionHandler.execute',
    'src/contexts/maintenance/application/commands/handlers/sweep-line-usage.handler.ts#SweepLineUsageHandler.execute',
    'src/contexts/maintenance/application/queries/handlers/list-task-corrections.handler.ts#ListTaskCorrectionsHandler.execute',
  ],
  histories: HISTORIES,
  label: ({ way, through, first, later }) =>
    `${placeText(first)} ${way} through ${through}, and again as ${placeText(later)}`,
  resolve: (history: History) => history,
  model: ({ way, through, first, later }) => [
    expectedOf(way, through, first),
    expectedOf(way, through, later),
  ],
  driver: noting(async ({ way, through, first, later }, observe) => {
    const learning = new TeamLearning(first);
    const before = await learning.asked(way, through);

    learning.moved(later);
    observe('answers', [before, await learning.asked(way, through)]);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'answers',
      'only the team and the admins change what it learned',
      seen(observations, 'answers'),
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
      name: 'a stranger dismisses a pattern',
      law: 'only the team and the admins change what it learned',
      history: { enumerated: 0 },
      corrupt: saying('answers', [
        { answer: 'goes', changed: [`waiting is dismissed by ${PAT}`] },
        { answer: 'goes', changed: [`waiting is dismissed by ${PAT}`] },
      ]),
    },
  ],
});
