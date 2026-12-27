// Zoe is invited to a workspace that Leon owns and Ada administers: what each may do about it, and what must become of it.

import { AcceptInviteCommand } from '@identity/application/commands/accept-invite.command';
import { AcceptInviteHandler } from '@identity/application/commands/handlers/accept-invite.handler';
import { InviteToWorkspaceHandler } from '@identity/application/commands/handlers/invite-to-workspace.handler';
import { ResendInviteHandler } from '@identity/application/commands/handlers/resend-invite.handler';
import { RevokeInviteHandler } from '@identity/application/commands/handlers/revoke-invite.handler';
import { SuspendMemberHandler } from '@identity/application/commands/handlers/suspend-member.handler';
import { UnsuspendMemberHandler } from '@identity/application/commands/handlers/unsuspend-member.handler';
import { InviteToWorkspaceCommand } from '@identity/application/commands/invite-to-workspace.command';
import { ResendInviteCommand } from '@identity/application/commands/resend-invite.command';
import { RevokeInviteCommand } from '@identity/application/commands/revoke-invite.command';
import { SuspendMemberCommand } from '@identity/application/commands/suspend-member.command';
import { UnsuspendMemberCommand } from '@identity/application/commands/unsuspend-member.command';
import type { InviteToSend } from '@identity/application/ports/invite-mail.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { InviteMemberships } from '@identity/application/services/invite-memberships.service';
import { InviteSending } from '@identity/application/services/invite-sending.service';
import { WorkspaceAdministration } from '@identity/application/services/workspace-administration.service';
import { Team } from '@identity/domain/aggregates/team.aggregate';
import { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import { WorkspaceInviteAccepted } from '@identity/domain/events/workspace-invite-accepted.event';
import { InviteNotPendingError } from '@identity/domain/exceptions/invite-not-pending.error';
import { InviteStoppedError } from '@identity/domain/exceptions/invite-stopped.error';
import { InviteVersionConflictError } from '@identity/domain/exceptions/invite-version-conflict.error';
import { NotInTheWorkspaceError } from '@identity/domain/exceptions/not-in-the-workspace.error';
import { RoleAssignmentDeniedError } from '@identity/domain/exceptions/role-assignment-denied.error';
import { TeamVersionConflictError } from '@identity/domain/exceptions/team-version-conflict.error';
import { WorkspaceVersionConflictError } from '@identity/domain/exceptions/workspace-version-conflict.error';
import { inviteNotPending } from '@identity/domain/lifecycles/workspace-invite.lifecycle';
import { TeamKey } from '@identity/domain/value-objects/team-key.vo';
import { TeamName } from '@identity/domain/value-objects/team-name.vo';
import { WorkspaceName } from '@identity/domain/value-objects/workspace-name.vo';
import { WorkspaceRole } from '@identity/domain/value-objects/workspace-role.vo';
import { WorkspaceSlug } from '@identity/domain/value-objects/workspace-slug.vo';
import { TranslatedDomainError } from '@shared-kernel/application/errors/translated-domain-error';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

import { QUIET } from './live-stream-in-memory';
import { WorkspaceInMemory } from './workspace-in-memory';

export const STEPS = [
  'Leon invites her as an admin, onto no team',
  'Ada resends the last invite',
  'Leon revokes the last invite',
  'she opens the first link',
  'she opens the newest link',
  'Leon suspends Ada',
  'Leon lets Ada back in',
  'two weeks pass',
  'she is taken into the workspace',
  'she is taken onto the team',
  'Leon suspends her',
  'Leon lets her back in',
] as const;

export type Step = (typeof STEPS)[number];

type InvitedAs = 'admin' | 'member';

// ---- What must become of it ----

interface Invited {
  readonly as: InvitedAs;
  readonly ontoTheTeam: boolean;
  readonly by: 'Ada' | 'Leon';
  readonly link: number;
  readonly sentInWeek: number;
  readonly stage: 'open' | 'accepted' | 'revoked';
  readonly acceptedInWeek: number | null;
}

interface Joining {
  readonly as: InvitedAs;
  readonly ontoTheTeam: boolean;
}

export interface Expected {
  readonly week: number;
  readonly links: number;
  readonly adaHasAccess: boolean;
  readonly invites: readonly Invited[];
  // What she accepted is carried out later, in two parts that do not wait for each other.
  readonly intoTheWorkspace: readonly Joining[];
  readonly ontoTheTeam: readonly Joining[];
  readonly zoe: {
    readonly role: InvitedAs;
    readonly suspended: boolean;
  } | null;
  readonly onTheTeam: boolean;
}

export interface Taken {
  readonly answer: string;
  readonly next: Expected;
}

// Ada has invited Zoe as a member, onto the team.
export const INVITED: Expected = {
  week: 0,
  links: 1,
  adaHasAccess: true,
  invites: [
    {
      as: 'member',
      ontoTheTeam: true,
      by: 'Ada',
      link: 1,
      sentInWeek: 0,
      stage: 'open',
      acceptedInWeek: null,
    },
  ],
  intoTheWorkspace: [],
  ontoTheTeam: [],
  zoe: null,
  onTheTeam: false,
};

const lastOf = ({ invites }: Expected): Invited => {
  const last = itemAt(invites, invites.length - 1);

  if (!last) {
    throw new Error('Nobody was invited');
  }

  return last;
};

const replaced = (now: Expected, was: Invited, is: Invited): Expected => ({
  ...now,
  invites: now.invites.map((each) => (each === was ? is : each)),
});

const statusOf = (now: Expected, invite: Invited): string => {
  if (invite.stage !== 'open') {
    return invite.stage;
  }

  if (now.week - invite.sentInWeek >= 2) {
    return 'expired';
  }

  return invite.by === 'Leon' || now.adaHasAccess ? 'pending' : 'stopped';
};

const opened = (now: Expected, link: number): Taken => {
  const invite = now.invites.find((each) => each.link === link);

  if (!invite) {
    return { answer: 'nothing there', next: now };
  }

  const status = statusOf(now, invite);

  if (status !== 'pending') {
    return { answer: status, next: now };
  }

  const joining = { as: invite.as, ontoTheTeam: invite.ontoTheTeam };

  return {
    answer: 'done',
    next: {
      ...replaced(now, invite, {
        ...invite,
        stage: 'accepted',
        acceptedInWeek: now.week,
      }),
      intoTheWorkspace: [...now.intoTheWorkspace, joining],
      ontoTheTeam: [...now.ontoTheTeam, joining],
    },
  };
};

const invitedAgain = (now: Expected): Taken => {
  const last = lastOf(now);

  if (now.zoe || last.acceptedInWeek === now.week) {
    return { answer: 'already-a-member', next: now };
  }

  const link = now.links + 1;
  const sent: Invited = {
    as: 'admin',
    ontoTheTeam: false,
    by: 'Leon',
    link,
    sentInWeek: now.week,
    stage: 'open',
    acceptedInWeek: null,
  };

  return last.stage === 'open'
    ? {
        answer: 'resent',
        next: { ...replaced(now, last, sent), links: link },
      }
    : {
        answer: 'invited',
        next: { ...now, invites: [...now.invites, sent], links: link },
      };
};

const takenIn = (now: Expected): Expected => {
  const first = firstOf(now.intoTheWorkspace);

  return {
    ...now,
    intoTheWorkspace: [],
    zoe: now.zoe ?? (first ? { role: first.as, suspended: false } : null),
  };
};

// Whoever is not in the workspace yet is tried again later.
const takenOntoTheTeam = (now: Expected): Expected =>
  now.zoe
    ? {
        ...now,
        ontoTheTeam: [],
        onTheTeam:
          now.onTheTeam || now.ontoTheTeam.some((each) => each.ontoTheTeam),
      }
    : now;

const carriedOut = (now: Expected): Expected => takenOntoTheTeam(takenIn(now));

export const mustBecome = (
  now: Expected,
  step: Step,
  link = now.links,
): Taken => {
  const last = lastOf(now);

  switch (step) {
    case 'Leon invites her as an admin, onto no team':
      return invitedAgain(now);
    case 'Ada resends the last invite':
      if (!now.adaHasAccess) {
        return { answer: 'nothing there', next: now };
      }

      return last.stage === 'open'
        ? {
            answer: 'done',
            next: {
              ...replaced(now, last, {
                ...last,
                by: 'Ada',
                link: now.links + 1,
                sentInWeek: now.week,
              }),
              links: now.links + 1,
            },
          }
        : { answer: last.stage, next: now };
    case 'Leon revokes the last invite':
      return last.stage === 'accepted'
        ? { answer: 'accepted', next: now }
        : {
            answer: 'done',
            next: replaced(now, last, { ...last, stage: 'revoked' }),
          };
    case 'she opens the first link':
      return opened(now, 1);
    case 'she opens the newest link':
      return opened(now, link);
    case 'Leon suspends Ada':
      return { answer: 'done', next: { ...now, adaHasAccess: false } };
    case 'Leon lets Ada back in':
      return { answer: 'done', next: { ...now, adaHasAccess: true } };
    case 'two weeks pass':
      return { answer: 'done', next: { ...now, week: now.week + 2 } };
    case 'she is taken into the workspace':
      return { answer: 'done', next: takenIn(now) };
    case 'she is taken onto the team':
      return { answer: 'done', next: takenOntoTheTeam(now) };
    case 'Leon suspends her':
    case 'Leon lets her back in':
      return now.zoe
        ? {
            answer: 'done',
            next: {
              ...now,
              zoe: { ...now.zoe, suspended: step === 'Leon suspends her' },
            },
          }
        : { answer: 'refused', next: now };
  }
};

export interface End {
  readonly invites: readonly string[];
  readonly mailed: number;
  readonly zoe: { readonly role: string; readonly suspended: boolean } | null;
  readonly onTheTeam: boolean;
}

export const endOf = (now: Expected): End => {
  const end = carriedOut(now);

  return {
    invites: end.invites.map((each) => statusOf(end, each)),
    mailed: end.links,
    zoe: end.zoe,
    onTheTeam: end.onTheTeam,
  };
};

// ---- What does become of it ----

const WEEK = 7 * 24 * 60 * 60 * 1000;

const LEON = UserId.of('leon');
const ADA = UserId.of('ada');
const ZOE = UserId.of('zoe');
const ZOES_EMAIL = 'zoe@example.com';

const linked = (link: number): string => `link-${link}`;

const hashOf = (token: string): string =>
  Number(token.slice('link-'.length)).toString(16).padStart(64, '0');

const statusByMessage = new Map(
  (['accepted', 'revoked', 'expired'] as const).map((status) => [
    inviteNotPending(status).message,
    status,
  ]),
);

const answerTo = async (
  request: Promise<{ readonly outcome: string } | object | boolean | null>,
): Promise<string> => {
  try {
    const answer = await request;

    if (answer === null || answer === false) {
      return 'nothing there';
    }

    return typeof answer === 'object' && 'outcome' in answer
      ? answer.outcome
      : 'done';
  } catch (error) {
    const refusal =
      error instanceof TranslatedDomainError ? error.refusal : error;
    if (refusal instanceof InviteNotPendingError) {
      const status = statusByMessage.get(refusal.message);
      if (status !== undefined) {
        return status;
      }
    }
    if (refusal instanceof InviteStoppedError) {
      return 'stopped';
    }
    if (
      refusal instanceof InviteVersionConflictError ||
      refusal instanceof WorkspaceVersionConflictError ||
      refusal instanceof TeamVersionConflictError
    ) {
      return 'changed meanwhile';
    }
    if (
      refusal instanceof RoleAssignmentDeniedError &&
      refusal.denial === 'not-a-member'
    ) {
      return 'refused';
    }
    throw error;
  }
};

export class Invitations {
  readonly memory: WorkspaceInMemory;
  readonly #mails: InviteToSend[] = [];
  #intoTheWorkspace: WorkspaceInviteAccepted[] = [];
  #ontoTheTeam: WorkspaceInviteAccepted[] = [];
  #now = new Date('2026-09-12T09:00:00.000Z');
  #links = 0;
  #ids = 0;

  readonly #clock = { now: () => this.#now, sleep: async () => {} };

  readonly #tokens = {
    issue: () => {
      this.#links += 1;

      return {
        token: linked(this.#links),
        hash: hashOf(linked(this.#links)),
      };
    },
    hash: hashOf,
  };

  readonly #people = partial<PersonReaderPort>({
    find: async (id) => ({ id, name: id.value, image: null }),
  });

  readonly #sending = new InviteSending(
    this.#people,
    { send: async (mail) => void this.#mails.push(mail) },
    QUIET,
  );

  constructor() {
    const id = WorkspaceId.of('ws_1');

    this.memory = new WorkspaceInMemory(
      Workspace.rehydrate({
        id,
        name: WorkspaceName.of('Acme'),
        slug: WorkspaceSlug.of('acme'),
        members: [
          { userId: LEON, role: WorkspaceRole.owner, suspendedAt: null },
          { userId: ADA, role: WorkspaceRole.admin, suspendedAt: null },
        ],
        version: 0,
      }),
      Team.rehydrate({
        id: TeamId.of('team_1'),
        workspaceId: id,
        key: TeamKey.of('mobile'),
        name: TeamName.of('Mobile'),
        origin: 'configuration',
        members: [LEON],
        version: 0,
      }),
    );
  }

  static async begun(): Promise<Invitations> {
    const invitations = new Invitations();

    await invitations.invite('ada', 'member', ['team_1']);

    return invitations;
  }

  get newestLink(): number {
    return this.#mails.length;
  }

  async take(step: Step, link = this.newestLink): Promise<string> {
    const answer = await answerTo(this.request(step, link));

    const accepted = this.memory.events
      .splice(0)
      .filter((each) => each instanceof WorkspaceInviteAccepted);

    this.#intoTheWorkspace.push(...accepted);
    this.#ontoTheTeam.push(...accepted);

    return answer;
  }

  // Everything is delivered in the end, and a delivery can come twice.
  async end(): Promise<End> {
    const again = [this.#intoTheWorkspace, this.#ontoTheTeam];

    await this.takeIn();
    await this.takeOntoTheTeam();
    [this.#intoTheWorkspace, this.#ontoTheTeam] = again;
    await this.takeOntoTheTeam();
    await this.takeIn();

    const { workspace, team, invites } = this.memory;
    const role = workspace.roleOf(ZOE);

    return {
      invites: invites.map((each) => each.statusAt(this.#now, workspace)),
      mailed: this.#mails.length,
      zoe: role && {
        role: role.value,
        suspended: workspace.isSuspended(ZOE),
      },
      onTheTeam: team.hasMember(ZOE),
    };
  }

  private get memberships(): InviteMemberships {
    return new InviteMemberships(
      this.memory.workspaces,
      this.memory.teams,
      this.#people,
    );
  }

  private async takeIn(): Promise<void> {
    const due = this.#intoTheWorkspace;

    this.#intoTheWorkspace = [];

    for (const each of due) {
      await this.memberships.joinWorkspace(each);
    }
  }

  private async takeOntoTheTeam(): Promise<void> {
    const due = this.#ontoTheTeam;

    this.#ontoTheTeam = [];

    for (const each of due) {
      try {
        await this.memberships.joinTeams(each);
      } catch (error) {
        if (!(error instanceof NotInTheWorkspaceError)) {
          throw error;
        }

        this.#ontoTheTeam.push(each);
      }
    }
  }

  private async request(step: Step, link: number) {
    const { workspaces, invites, inviteRepository } = this.memory;
    const administration = new WorkspaceAdministration(workspaces);
    const last = invites[invites.length - 1]?.id.value ?? '';

    switch (step) {
      case 'Leon invites her as an admin, onto no team':
        return this.invite('leon', 'admin', []);
      case 'Ada resends the last invite':
        return new ResendInviteHandler(
          administration,
          inviteRepository,
          this.memory.teams,
          this.#sending,
          this.#tokens,
          this.#clock,
        ).execute(new ResendInviteCommand('acme', last, 'ada'));
      case 'Leon revokes the last invite':
        return new RevokeInviteHandler(
          administration,
          inviteRepository,
          this.#clock,
        ).execute(new RevokeInviteCommand('acme', last, 'leon'));
      case 'she opens the first link':
        return this.open(1);
      case 'she opens the newest link':
        return this.open(link);
      case 'two weeks pass':
        this.#now = new Date(this.#now.getTime() + 2 * WEEK);
        return true;
      case 'she is taken into the workspace':
        await this.takeIn();
        return true;
      case 'she is taken onto the team':
        await this.takeOntoTheTeam();
        return true;
      case 'Leon suspends Ada':
        return this.suspend('ada');
      case 'Leon suspends her':
        return this.suspend('zoe');
      case 'Leon lets Ada back in':
        return this.letBackIn('ada');
      case 'Leon lets her back in':
        return this.letBackIn('zoe');
    }
  }

  private invite(by: string, role: string, teams: readonly string[]) {
    return new InviteToWorkspaceHandler(
      new WorkspaceAdministration(this.memory.workspaces),
      this.memory.inviteRepository,
      this.memory.teams,
      {
        listedByEmail: async (_, email) =>
          email === ZOES_EMAIL && this.memory.workspace.isListed(ZOE)
            ? ZOE
            : null,
        emailsOf: async () => [],
      },
      this.#sending,
      this.#tokens,
      {
        generate: () => {
          this.#ids += 1;

          return `invite_${this.#ids}`;
        },
      },
      this.#clock,
    ).execute(
      new InviteToWorkspaceCommand('acme', ZOES_EMAIL, role, teams, by),
    );
  }

  private open(link: number) {
    return new AcceptInviteHandler(
      this.memory.inviteRepository,
      this.memory.workspaces,
      this.#tokens,
      this.#clock,
      { inTransaction: (work) => work() },
    ).execute(
      new AcceptInviteCommand(
        this.#mails[link - 1]?.token ?? linked(0),
        'zoe',
        ZOES_EMAIL,
      ),
    );
  }

  private suspend(whom: string) {
    return new SuspendMemberHandler(
      this.memory.workspaces,
      this.#clock,
      QUIET,
    ).execute(new SuspendMemberCommand('acme', whom, 'leon'));
  }

  private letBackIn(whom: string) {
    return new UnsuspendMemberHandler(
      this.memory.workspaces,
      this.#clock,
      QUIET,
    ).execute(new UnsuspendMemberCommand('acme', whom, 'leon'));
  }
}
