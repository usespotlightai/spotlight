// Three people of a workspace, what one may ask of another, and what must become of it. The rules are written here in words of their own, from the
// messages people get: "Only an owner or an admin can set roles", "You can only set roles for people below you", "You cannot assign a role above your
// own", "This person is suspended. Unsuspend them first", "You cannot suspend yourself", "Only an owner can suspend or unsuspend another owner", "The workspace needs at least one owner".

import { ChangeMemberRoleCommand } from '@identity/application/commands/change-member-role.command';
import { ChangeMemberRoleHandler } from '@identity/application/commands/handlers/change-member-role.handler';
import { LeaveWorkspaceHandler } from '@identity/application/commands/handlers/leave-workspace.handler';
import { SuspendMemberHandler } from '@identity/application/commands/handlers/suspend-member.handler';
import { UnsuspendMemberHandler } from '@identity/application/commands/handlers/unsuspend-member.handler';
import { LeaveWorkspaceCommand } from '@identity/application/commands/leave-workspace.command';
import { SuspendMemberCommand } from '@identity/application/commands/suspend-member.command';
import { UnsuspendMemberCommand } from '@identity/application/commands/unsuspend-member.command';
import { Team } from '@identity/domain/aggregates/team.aggregate';
import { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import { LastOwnerError } from '@identity/domain/exceptions/last-owner.error';
import { WorkspaceVersionConflictError } from '@identity/domain/exceptions/workspace-version-conflict.error';
import { TeamKey } from '@identity/domain/value-objects/team-key.vo';
import { TeamName } from '@identity/domain/value-objects/team-name.vo';
import { WorkspaceName } from '@identity/domain/value-objects/workspace-name.vo';
import { WorkspaceRole } from '@identity/domain/value-objects/workspace-role.vo';
import { WorkspaceSlug } from '@identity/domain/value-objects/workspace-slug.vo';
import { TranslatedDomainError } from '@shared-kernel/application/errors/translated-domain-error';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

import { QUIET } from './live-stream-in-memory';
import { WorkspaceInMemory } from './workspace-in-memory';

export const PEOPLE = ['Ann', 'Bob', 'Cat'] as const;

export type Person = (typeof PEOPLE)[number];

export const ROLES = ['owner', 'admin', 'member'] as const;

export type Role = (typeof ROLES)[number];

interface Seat {
  readonly role: Role;
  readonly suspended: boolean;
}

export type Roster = Readonly<Record<Person, Seat>>;

export type Ask =
  | {
      readonly kind: 'role';
      readonly by: Person;
      readonly whose: Person;
      readonly role: Role;
    }
  | {
      readonly kind: 'suspend' | 'unsuspend';
      readonly by: Person;
      readonly whose: Person;
    }
  | { readonly kind: 'leave'; readonly by: Person };

const SEATS: readonly Seat[] = ROLES.flatMap((role) =>
  [false, true].map((suspended) => ({ role, suspended })),
);

const owns = (seat: Seat): boolean => seat.role === 'owner' && !seat.suspended;

export const ownersOf = (roster: Roster): number =>
  PEOPLE.filter((each) => owns(roster[each])).length;

// Every roster that a workspace can have: somebody with access owns it.
export const ROSTERS: readonly Roster[] = SEATS.flatMap((Ann) =>
  SEATS.flatMap((Bob) => SEATS.map((Cat): Roster => ({ Ann, Bob, Cat }))),
).filter((roster) => ownersOf(roster) > 0);

export const ASKS: readonly Ask[] = PEOPLE.flatMap((by): readonly Ask[] => [
  { kind: 'leave', by },
  ...PEOPLE.flatMap((whose): readonly Ask[] => [
    { kind: 'suspend', by, whose },
    { kind: 'unsuspend', by, whose },
    ...ROLES.map((role): Ask => ({ kind: 'role', by, whose, role })),
  ]),
]);

export const rosterText = (roster: Roster): string =>
  PEOPLE.map(
    (each) =>
      `${each} ${roster[each].suspended ? 'suspended ' : ''}${roster[each].role}`,
  ).join(', ');

export const askText = (ask: Ask): string =>
  ask.kind === 'leave'
    ? `${ask.by} leaves`
    : ask.kind === 'role'
      ? `${ask.by} makes ${ask.whose} ${ask.role}`
      : `${ask.by} ${ask.kind}s ${ask.whose}`;

export type Answer = 'done' | 'not theirs to see' | 'refused' | 'last owner';

export interface Outcome {
  readonly answer: Answer;
  readonly roster: Roster;
}

// ---- The rules ----

const asked = (roster: Roster, ask: Ask): Answer => {
  const asker = roster[ask.by];

  if (asker.suspended) {
    return 'not theirs to see';
  }

  const target = roster[ask.kind === 'leave' ? ask.by : ask.whose];
  const last = owns(target) && ownersOf(roster) === 1;

  if (ask.kind === 'leave') {
    return last ? 'last owner' : 'done';
  }

  if (asker.role === 'member') {
    return 'refused';
  }

  if (ask.kind === 'role') {
    if (last && ask.role !== 'owner') {
      return asker.role === 'owner' ? 'last owner' : 'refused';
    }

    if (target.suspended) {
      return 'refused';
    }

    const above = target.role !== 'member' || ask.role === 'owner';

    return asker.role === 'owner' || !above || target.role === ask.role
      ? 'done'
      : 'refused';
  }

  if (target.role === 'owner' && asker.role !== 'owner') {
    return 'refused';
  }

  return last ? 'last owner' : ask.by === ask.whose ? 'refused' : 'done';
};

export const outcomeOf = (roster: Roster, ask: Ask): Outcome => {
  const answer = asked(roster, ask);

  if (answer !== 'done') {
    return { answer, roster };
  }

  const whose = ask.kind === 'leave' ? ask.by : ask.whose;
  const seat: Seat =
    ask.kind === 'role'
      ? { ...roster[whose], role: ask.role }
      : { ...roster[whose], suspended: ask.kind !== 'unsuspend' };

  return { answer, roster: { ...roster, [whose]: seat } };
};

// ---- The workspace ----

const NOW = new Date('2026-09-12T09:00:00.000Z');

const CLOCK = { now: () => NOW, sleep: async () => {} };

export const idOf = (person: Person): UserId => UserId.of(person);

export const workspaceOf = (roster: Roster): WorkspaceInMemory => {
  const id = WorkspaceId.of('ws_1');

  return new WorkspaceInMemory(
    Workspace.rehydrate({
      id,
      name: WorkspaceName.of('Acme'),
      slug: WorkspaceSlug.of('acme'),
      members: PEOPLE.map((each) => ({
        userId: idOf(each),
        role: WorkspaceRole.of(roster[each].role),
        suspendedAt: roster[each].suspended ? NOW : null,
      })),
      version: 0,
    }),
    Team.rehydrate({
      id: TeamId.of('team_1'),
      workspaceId: id,
      key: TeamKey.of('mobile'),
      name: TeamName.of('Mobile'),
      origin: 'configuration',
      members: [idOf('Cat')],
      version: 0,
    }),
  );
};

const handled = (
  { workspaces }: WorkspaceInMemory,
  ask: Ask,
): Promise<boolean> => {
  switch (ask.kind) {
    case 'role':
      return new ChangeMemberRoleHandler(workspaces).execute(
        new ChangeMemberRoleCommand('acme', ask.whose, ask.role, ask.by),
      );
    case 'suspend':
      return new SuspendMemberHandler(workspaces, CLOCK, QUIET).execute(
        new SuspendMemberCommand('acme', ask.whose, ask.by),
      );
    case 'unsuspend':
      return new UnsuspendMemberHandler(workspaces, CLOCK, QUIET).execute(
        new UnsuspendMemberCommand('acme', ask.whose, ask.by),
      );
    case 'leave':
      return new LeaveWorkspaceHandler(workspaces, CLOCK, QUIET).execute(
        new LeaveWorkspaceCommand('acme', ask.by),
      );
  }
};

export const answered = async (
  memory: WorkspaceInMemory,
  ask: Ask,
): Promise<Answer | 'changed meanwhile'> => {
  try {
    return (await handled(memory, ask)) ? 'done' : 'not theirs to see';
  } catch (error) {
    const kind =
      error instanceof Error && 'kind' in error ? error.kind : undefined;
    const refusal =
      error instanceof TranslatedDomainError ? error.refusal : error;

    if (kind === 'not-allowed') {
      return 'refused';
    }

    if (kind === 'conflict' && refusal instanceof LastOwnerError) {
      return 'last owner';
    }

    if (
      kind === 'conflict' &&
      refusal instanceof WorkspaceVersionConflictError
    ) {
      return 'changed meanwhile';
    }

    throw error;
  }
};

export const rosterIn = ({ workspace }: WorkspaceInMemory): Roster => {
  const seatOf = (person: Person): Seat => {
    const role = workspace.roleOf(idOf(person));

    if (!role) {
      throw new Error(`${person} is not on the roster`);
    }

    return {
      role: role.value,
      suspended: workspace.isSuspended(idOf(person)),
    };
  };

  return { Ann: seatOf('Ann'), Bob: seatOf('Bob'), Cat: seatOf('Cat') };
};
