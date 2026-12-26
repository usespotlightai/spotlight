// What one person of a workspace may do to another, from every roster a workspace of three can have, and what each may do in it afterwards.
//
//   Ann owner, Bob admin, Cat member: Bob makes Cat admin    // → done
//   Ann owner, Bob admin, Cat member: Ann leaves    // → refused: the workspace needs an owner
//   Ann owner, Bob suspended owner, Cat member: Ann makes Ann admin    // → refused: Bob does not count
import { WorkspaceAccess } from '@identity/application/services/workspace-access.service';
import {
  PersonPrincipal,
  type Principal,
} from '@shared-kernel/domain/value-objects/principal.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import type { WorkspaceInMemory } from './workspace-in-memory';
import {
  answered,
  type Ask,
  ASKS,
  askText,
  idOf,
  outcomeOf,
  ownersOf,
  PEOPLE,
  type Person,
  ROLES,
  type Roster,
  rosterIn,
  ROSTERS,
  rosterText,
  workspaceOf,
} from './workspace-members';

interface History {
  readonly roster: Roster;
  readonly ask: Ask;
}

type May = Readonly<Record<string, boolean>>;

// Cat is on the team. Whoever has access sees the workspace; owners and admins act on every team, others on their own.
const mayDo = (roster: Roster, person: Person): May => {
  const { role, suspended } = roster[person];
  const admin = !suspended && role !== 'member';

  return {
    sees: !suspended,
    'may view': !suspended,
    administers: admin,
    'acts on the team': admin || (!suspended && person === 'Cat'),
    'joined the team': !suspended && person === 'Cat',
    'is among those with access': !suspended,
  };
};

// What the page offers one person for another: only what would be done and would change something.
const offersFor = (roster: Roster, by: Person, whose: Person): unknown => {
  const changes = (ask: Ask): boolean => {
    const outcome = outcomeOf(roster, ask);

    return (
      outcome.answer === 'done' &&
      rosterText(outcome.roster) !== rosterText(roster)
    );
  };
  const roles = ROLES.filter((role) =>
    changes({ kind: 'role', by, whose, role }),
  );

  return {
    roles:
      roles.length === 0
        ? []
        : ROLES.filter(
            (role) => roles.includes(role) || role === roster[whose].role,
          ),
    suspend: changes({ kind: 'suspend', by, whose }),
    unsuspend: changes({ kind: 'unsuspend', by, whose }),
  };
};

const rolesOf =
  (memory: WorkspaceInMemory) =>
  async (person: UserId, workspaces: readonly WorkspaceId[]) => {
    const member = memory.workspace.members.find(
      (each) => each.userId.equals(person) && each.suspendedAt === null,
    );

    return new Map(
      member
        ? workspaces.map((each) => [each.value, member.role.value] as const)
        : [],
    );
  };

const accessOf = async (
  memory: WorkspaceInMemory,
  person: Person,
): Promise<May> => {
  const access = new WorkspaceAccess(
    { rolesOf: rolesOf(memory) },
    memory.workspaces,
    memory.teams,
  );
  const viewer = idOf(person);
  const principal: Principal = PersonPrincipal.of(viewer);
  const { id } = memory.workspace;
  const permissions = await access.permissionsIn(id, principal);
  const team = await access.accessOnTeam(memory.team.id, principal);
  const others = await access.teamAccessOfMembers(id);

  return {
    sees: permissions !== null,
    'may view': await access.mayView(viewer, id),
    administers: permissions?.isAdmin ?? false,
    'acts on the team': team.actsOn,
    'joined the team': team.joined,
    'is among those with access': others.some((each) =>
      each.viewer.equals(viewer),
    ),
  };
};

const pairs = PEOPLE.flatMap((by) =>
  PEOPLE.map((whose) => [by, whose] as const),
);

oracleProperty({
  id: 'workspace-member-changes',
  law: {
    statement:
      'An owner may change anybody, an admin may change members, and may suspend other admins, and a member may only leave. Nobody suspends themselves, and nobody changes the role of somebody suspended. The last owner with access can neither leave, be suspended nor be lowered. A refused request changes nothing, and one that changes nothing writes nothing. What a person may do afterwards follows from their role and access alone, and the page offers exactly what would be done.',
    authority:
      "The messages in role-assignment-denied.error.ts and last-owner.error.ts. workspace.aggregate.spec.ts: 'keeps the last owner, who is all that can put anything right', 'counts only owners with access as owners', 'refuses to change the role of somebody suspended', 'offers what it would allow, and nothing it would deny'.",
    limits:
      'Three people, one of them on the one team, and one request from every roster they can have. As each request starts from what is stored, this covers any number of requests after each other. The database that reads the roles is a stand-in.',
  },
  owns: [
    'src/contexts/identity/domain/aggregates/workspace.aggregate.ts#Workspace.changeRole',
    'src/contexts/identity/domain/aggregates/workspace.aggregate.ts#Workspace.suspend',
    'src/contexts/identity/domain/aggregates/workspace.aggregate.ts#Workspace.unsuspend',
    'src/contexts/identity/domain/aggregates/workspace.aggregate.ts#Workspace.leave',
    'src/contexts/identity/domain/aggregates/workspace.aggregate.ts#Workspace.assignableRolesFor',
    'src/contexts/identity/domain/aggregates/workspace.aggregate.ts#Workspace.mayBeSuspended',
    'src/contexts/identity/domain/aggregates/workspace.aggregate.ts#Workspace.mayBeUnsuspended',
    'src/contexts/identity/domain/aggregates/workspace.aggregate.ts#Workspace.mayLeave',
    'src/contexts/identity/domain/services/role-assignment.ts#roleAssignmentDenial',
    'src/contexts/identity/domain/services/role-assignment.ts#assignableRoles',
    'src/contexts/identity/domain/services/member-suspension.ts#suspensionDenial',
    'src/contexts/identity/domain/services/member-suspension.ts#leaveDenial',
    'src/contexts/identity/application/commands/handlers/change-member-role.handler.ts#ChangeMemberRoleHandler.execute',
    'src/contexts/identity/application/services/workspace-access.service.ts#WorkspaceAccess.accessOnTeam',
    'src/contexts/identity/application/services/workspace-access.service.ts#WorkspaceAccess.teamAccessOfMembers',
  ],
  histories: ROSTERS.flatMap((roster) =>
    ASKS.map((ask): History => ({ roster, ask })),
  ),
  label: ({ roster, ask }) => `${rosterText(roster)}: ${askText(ask)}`,
  resolve: (history: History) => history,
  model: ({ roster, ask }) => {
    const { answer, roster: after } = outcomeOf(roster, ask);
    const isChanged = rosterText(after) !== rosterText(roster);

    return {
      result: {
        answer,
        roster: rosterText(after),
        written: isChanged,
        said: isChanged ? 1 : 0,
        owned: ownersOf(after) > 0,
      },
      access: PEOPLE.map((each) => mayDo(after, each)),
      offers: {
        others: pairs.map(([by, whose]) => offersFor(after, by, whose)),
        leave: PEOPLE.map(
          (by) => outcomeOf(after, { kind: 'leave', by }).answer === 'done',
        ),
      },
    };
  },
  driver: noting(async (history, observe) => {
    const memory = workspaceOf(history.roster);
    const answer = await answered(memory, history.ask);
    const { workspace } = memory;

    observe('result', {
      answer,
      roster: rosterText(rosterIn(memory)),
      written: workspace.version > 0,
      said: memory.events.length,
      owned: workspace.members.some(
        (each) => each.role.isOwner && each.suspendedAt === null,
      ),
    });
    observe(
      'access',
      await Promise.all(PEOPLE.map((each) => accessOf(memory, each))),
    );
    observe('offers', {
      others: pairs.map(([by, whose]) => ({
        roles: workspace
          .assignableRolesFor(idOf(whose), idOf(by))
          .map((each) => each.value),
        suspend: workspace.mayBeSuspended(idOf(whose), idOf(by)),
        unsuspend: workspace.mayBeUnsuspended(idOf(whose), idOf(by)),
      })),
      leave: PEOPLE.map((each) => workspace.mayLeave(idOf(each))),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'result',
      'only what they may do is done',
      seen(observations, 'result'),
      expected.result,
    ) ??
    differs(
      'access',
      'access follows from role and suspension',
      seen(observations, 'access'),
      expected.access,
    ) ??
    differs(
      'offers',
      'the page offers what would be done',
      seen(observations, 'offers'),
      expected.offers,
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
      name: 'nothing is answered',
      law: 'only what they may do is done',
      history: { enumerated: 0 },
      corrupt: saying('result', null),
    },
    {
      name: 'nobody has access',
      law: 'access follows from role and suspension',
      history: { enumerated: 0 },
      corrupt: saying('access', []),
    },
    {
      name: 'the page offers nothing',
      law: 'the page offers what would be done',
      history: { enumerated: 0 },
      corrupt: saying('offers', null),
    },
  ],
});
