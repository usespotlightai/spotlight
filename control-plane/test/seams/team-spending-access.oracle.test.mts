// Who may spend a team's money on its stations, by every way in, each time they ask.
//
//   a member of the team tests a change in a chat    // → it starts
//   they are taken off the team, and ask again in the same chat    // → told who can, and nothing starts
//   an admin who is not on the team files a pattern    // → filed, in their name
//   a suspended owner joins a running search    // → told who can
//   Spotlight files a pattern as a search by itself    // → it starts, whoever is on the team
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  type Outcome,
  PAT,
  type Place,
  PLACES,
  placeText,
  SPOTLIGHT,
  TeamMoney,
  type Way,
  WAYS,
} from './team-money-ways-in';

interface History {
  readonly way: Way;
  // Where the person stands when the chat opens and they first ask, and when they ask again in it.
  readonly first: Place;
  readonly later: Place;
}

const HISTORIES: readonly History[] = WAYS.flatMap((way) =>
  PLACES.flatMap((first) =>
    PLACES.map((later): History => ({ way, first, later })),
  ),
);

const placeOf = (role: 'owner' | 'admin' | 'member', onTeam: boolean): number =>
  PLACES.findIndex(
    (each) =>
      each !== null &&
      each.role === role &&
      each.onTeam === onTeam &&
      !each.suspended,
  );

const historyOf = (way: Way, first: number, later: number): number =>
  WAYS.indexOf(way) * PLACES.length ** 2 + first * PLACES.length + later;

// ---- The rule ----

const hasAccess = (place: Place): boolean => place !== null && !place.suspended;

// The team's own people, and those who run the workspace; nobody whose access has ended.
const spends = (place: Place): boolean =>
  hasAccess(place) && (place?.onTeam === true || place?.role !== 'member');

// What a way adds for one who may: a search counts with the change or the fix asked of it.
const ADDS: Readonly<Record<Way, number>> = {
  'tests a change in a chat': 2,
  'tests a fix for a pattern in a chat': 2,
  'starts a search in a chat': 2,
  'joins a running search in a chat': 1,
  'files a pattern as a task': 1,
  'files a pattern as a search': 2,
  'files a pattern from the runs': 1,
  'reads whether they may file one': 0,
  'reads whether they may file one from the runs': 0,
  'stops a search': 0,
  'has Spotlight file one by itself': 2,
};

// Those who cannot open the team's pages are not told what is there; a chat has shown them its station already.
const isFromAPage = (way: Way): boolean =>
  way.startsWith('files') || way.startsWith('reads');

const nothing = (answer: Outcome['answer']): Outcome => ({
  answer,
  spent: 0,
  by: [],
});

const expectedOf = (way: Way, place: Place): Outcome => {
  if (way === 'has Spotlight file one by itself') {
    return { answer: 'goes', spent: ADDS[way], by: [SPOTLIGHT] };
  }

  if (spends(place)) {
    return {
      answer: 'goes',
      spent: ADDS[way],
      by: ADDS[way] > 0 ? [PAT] : [],
    };
  }

  return nothing(
    way === 'stops a search' || (isFromAPage(way) && !hasAccess(place))
      ? 'not found'
      : 'told who can',
  );
};

oracleProperty({
  id: 'team-spending-access',
  law: {
    statement:
      'Who may stop a search of a team’s station may start one, and nobody else may: an active member of the team, or an active owner or admin of its workspace. It is asked each time, of a test or a search from a chat, a change that joins a running search, a search for a pattern and the filing of a pattern alike. What starts or is filed bears their name. Another person who asks is told who can, nothing starts and nothing is filed, and the page says so beforehand. What Spotlight starts by itself asks for nobody’s place.',
    authority:
      "station-change-tests.spec.ts: 'starts no %s for a person who is not on the team', 'lets a person removed from the team after their search began add nothing more to it', 'asks for no person’s place on the team when Spotlight asks by itself'. team-patterns.service.spec.ts: 'is not given to a reader to %s, who is told who can'.",
    limits:
      "One person, one team, one station and two requests. The person’s place is set in the stored workspace, not through the requests that change it. The services stay the same from one request to the next, and what they stored is emptied, so the second is not refused for the first. The filed task is listed, not run. Patterns that become a memory are left out. API tokens cannot reach these ways in, and are left out; workspace-access.service.spec.ts holds the rule for them: 'is a token with the scopes %j: %s'.",
  },
  owns: [
    'src/contexts/replays/application/services/station-change-tests.service.ts#StationChangeTests.mayStart',
    'src/contexts/replays/infrastructure/acl/people.adapter.ts#People.membershipOn',
    'src/contexts/identity/application/services/workspace-access.service.ts#WorkspaceAccess.actorOnTeam',
    'src/contexts/maintenance/application/commands/handlers/file-pattern.handler.ts#FilePatternHandler.execute',
    'src/contexts/maintenance/application/queries/handlers/read-pattern.handler.ts#ReadPatternHandler.execute',
    'src/contexts/maintenance/application/services/maintenance-access.service.ts#MaintenanceAccess.mayAct',
    'src/contexts/maintenance/application/services/team-patterns.service.ts#TeamPatterns.toChange',
    'src/contexts/maintenance/infrastructure/acl/people.adapter.ts#People.mayAct',
    'src/contexts/maintenance/infrastructure/acl/routes.adapter.ts#Routes.search',
  ],
  histories: HISTORIES,
  label: ({ way, first, later }) =>
    `${placeText(first)} ${way}, and again as ${placeText(later)}`,
  resolve: (history: History) => history,
  model: ({ way, first, later }) => [
    expectedOf(way, first),
    expectedOf(way, later),
  ],
  driver: noting(async ({ way, first, later }, observe) => {
    const money = new TeamMoney(first);
    const before = await money.asked(way);

    money.moved(later);
    observe('answers', [before, await money.asked(way)]);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'answers',
      'only who may stop a search spends',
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
      name: 'a person taken off the team goes on',
      law: 'only who may stop a search spends',
      history: {
        enumerated: historyOf(
          'tests a change in a chat',
          placeOf('member', true),
          placeOf('member', false),
        ),
      },
      corrupt: saying('answers', [
        { answer: 'goes', spent: 2, by: [PAT] },
        { answer: 'goes', spent: 2, by: [PAT] },
      ]),
    },
  ],
});
