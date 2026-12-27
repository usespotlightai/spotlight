// Who may decide on the memories proposed for a team, by every way in, each time they ask.
//
//   a member of the team accepts a memory    // → accepted, in their name
//   they are taken off the team, and dismiss it    // → told who can, and nothing changes
//   an admin who is not on the team dismisses a memory in a pull request    // → GitHub is asked, and it closes in their name
//   a member of another team dismisses it    // → told who can, and GitHub is not asked
//   its pull request is merged on GitHub    // → merged, whoever is on the team
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  DECISIONS,
  type Outcome,
  PAT,
  TeamMemoryDecisions,
  type Through,
  type Way,
  WAYS,
} from './team-memory-decisions';
import { type Place, PLACES, placeText } from './team-money-ways-in';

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

// ---- The rule ----

const reads = (place: Place): boolean => place !== null && !place.suspended;

const acts = (place: Place): boolean =>
  reads(place) && (place?.onTeam === true || place?.role !== 'member');

const MERGED = 'proposal_one is merged, accepted by user_ann';

const DONE: Readonly<Record<Way, Outcome>> = {
  'accepts a memory': {
    answer: 'goes',
    askedGitHub: false,
    changed: [`proposal_one is accepted, accepted by ${PAT}`],
  },
  'dismisses a memory that waits': {
    answer: 'goes',
    askedGitHub: false,
    changed: [`proposal_one is closed, closed by ${PAT}`],
  },
  'dismisses a memory in a pull request': {
    answer: 'goes',
    askedGitHub: true,
    changed: [`proposal_one is closed, accepted by user_ann, closed by ${PAT}`],
  },
  'dismisses a memory that was just merged': {
    answer: 'too late',
    askedGitHub: true,
    changed: [MERGED],
  },
  'reads whether they may decide': {
    answer: 'goes',
    askedGitHub: false,
    changed: [],
  },
  'merges its pull request on GitHub': {
    answer: 'goes',
    askedGitHub: false,
    changed: [MERGED],
  },
};

const refused = (answer: Outcome['answer']): Outcome => ({
  answer,
  askedGitHub: false,
  changed: [],
});

const expectedOf = (way: Way, through: Through, place: Place): Outcome => {
  if (way === 'merges its pull request on GitHub') {
    return DONE[way];
  }

  // Another team has no such task, and those who cannot open the workspace are not told that there is one.
  if (through === 'the other team' || !reads(place)) {
    return refused('not found');
  }

  return acts(place) ? DONE[way] : refused('told who can');
};

oracleProperty({
  id: 'team-memory-access',
  law: {
    statement: `Who may file and dismiss a team’s patterns may also accept and dismiss the memories proposed for it, and nobody else may: an active member of the team, or an active owner or admin of its workspace. It is asked each time, of the person who asks, before anything is written and before GitHub is asked. Others who read the workspace still see the memories, are told beforehand that they may not decide, and change nothing with any of the ${DECISIONS.length} decisions. A pull request merged on GitHub merges its memory whoever is on the team.`,
    authority:
      "memory-access.service.spec.ts: 'is not a person who only reads the workspace, who still sees them and is told who can'. accept-memory.handler.spec.ts: 'writes nothing for a person who only reads the workspace, and says who can'. reject-memory.handler.spec.ts: 'neither asks GitHub nor writes for a person who only reads the workspace, and says who can (%s)'.",
    limits:
      'One person, two teams of one workspace, one task, one memory decided and one beside it, and two requests. The person’s place is set in the stored workspace, not through the requests that change it. The memories are put back between the two requests. The controller is left to memory-review.e2e-spec.ts, and what a decision does to a pull request to memory-proposal-lives.',
  },
  owns: [
    'src/contexts/identity/application/services/workspace-access.service.ts#WorkspaceAccess.actorOnTeam',
    'src/contexts/memory/infrastructure/acl/people.adapter.ts#People.mayAct',
    'src/contexts/memory/application/services/memory-access.service.ts#MemoryAccess.toDecide',
    'src/contexts/memory/application/services/memory-access.service.ts#MemoryAccess.mayDecide',
    'src/contexts/memory/application/commands/handlers/accept-memory.handler.ts#AcceptMemoryHandler.execute',
    'src/contexts/memory/application/commands/handlers/reject-memory.handler.ts#RejectMemoryHandler.execute',
    'src/contexts/memory/application/queries/handlers/read-memory-review.handler.ts#ReadMemoryReviewHandler.execute',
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
    const decisions = new TeamMemoryDecisions(first);
    const before = await decisions.asked(way, through);

    decisions.moved(later);
    observe('answers', [before, await decisions.asked(way, through)]);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'answers',
      'only the team and the admins decide on its memories',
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
      name: 'a stranger accepts a memory',
      law: 'only the team and the admins decide on its memories',
      history: { enumerated: 0 },
      corrupt: saying('answers', [
        DONE['accepts a memory'],
        DONE['accepts a memory'],
      ]),
    },
  ],
});
