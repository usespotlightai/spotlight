// Two people change the members of a workspace at the same moment: both requests load the same version.
//
//   Ann owner, Bob owner: Ann makes Bob member, and Bob makes Ann member    // → only the first is done
//   Ann owner, Bob owner: Ann leaves, and Bob leaves    // → only the first is done
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  answered,
  type Ask,
  ASKS,
  askText,
  outcomeOf,
  type Role,
  type Roster,
  rosterIn,
  rosterText,
  workspaceOf,
} from './workspace-members';

const seat = (role: Role, suspended = false) => ({ role, suspended });

const STARTS: readonly Roster[] = [
  { Ann: seat('owner'), Bob: seat('owner'), Cat: seat('member') },
  { Ann: seat('owner'), Bob: seat('admin'), Cat: seat('admin') },
  { Ann: seat('owner'), Bob: seat('owner', true), Cat: seat('admin') },
];

interface History {
  readonly roster: Roster;
  readonly first: Ask;
  readonly second: Ask;
}

oracleProperty({
  id: 'workspace-members-at-once',
  law: {
    statement:
      'Of two requests that load the same members, the one that writes last is refused if both would change something, and nothing of it stays. So two owners who lower, suspend or leave at the same moment always keep one of them.',
    authority:
      "workspace-version-conflict.error.ts: 'Workspace acme changed since you loaded it. Please reload and try again.' last-owner.error.ts: 'The workspace needs at least one owner.'",
    limits:
      'Two requests on three rosters. The database is a stand-in that refuses a save of an older version, as the repository does. Requests on other parts of the workspace are left out.',
  },
  owns: [
    'src/contexts/identity/application/commands/handlers/change-member-role.handler.ts#ChangeMemberRoleHandler.execute',
    'src/contexts/identity/application/commands/handlers/suspend-member.handler.ts#SuspendMemberHandler.execute',
    'src/contexts/identity/application/commands/handlers/unsuspend-member.handler.ts#UnsuspendMemberHandler.execute',
    'src/contexts/identity/application/commands/handlers/leave-workspace.handler.ts#LeaveWorkspaceHandler.execute',
  ],
  histories: STARTS.flatMap((roster) =>
    ASKS.flatMap((first) =>
      ASKS.map((second): History => ({ roster, first, second })),
    ),
  ),
  label: ({ roster, first, second }) =>
    `${rosterText(roster)}: ${askText(first)}, and ${askText(second)}`,
  resolve: (history: History) => history,
  model: ({ roster, first, second }) => {
    const one = outcomeOf(roster, first);
    const other = outcomeOf(roster, second);
    const isChangedBy = (after: Roster): boolean =>
      rosterText(after) !== rosterText(roster);
    const isLate = isChangedBy(one.roster) && isChangedBy(other.roster);

    return {
      answers: [one.answer, isLate ? 'changed meanwhile' : other.answer],
      roster: rosterText(isChangedBy(one.roster) ? one.roster : other.roster),
    };
  },
  driver: noting(async ({ roster, first, second }, observe) => {
    const memory = workspaceOf(roster);

    memory.loaded = memory.workspace;

    const answers = [
      await answered(memory, first),
      await answered(memory, second),
    ];

    observe('outcome', { answers, roster: rosterText(rosterIn(memory)) });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'only one of the two is done',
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
      name: 'nothing is said',
      law: 'only one of the two is done',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
  ],
});
