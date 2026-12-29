import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { NoticeRaised } from '@work/domain/events/notice-raised.event';
import { NoticeReopened } from '@work/domain/events/notice-reopened.event';
import { NoticeResolved } from '@work/domain/events/notice-resolved.event';
import { InvalidNoticeError } from '@work/domain/exceptions/invalid-notice.error';
import { NoticeAutoResolveError } from '@work/domain/exceptions/notice-auto-resolve.error';
import type { NoticeExternalLink } from '@work/domain/value-objects/notice-external-link.vo';
import type { NoticeForm } from '@work/domain/value-objects/notice-form';
import type { NoticeId } from '@work/domain/value-objects/notice-id.vo';
import type { NoticeLink } from '@work/domain/value-objects/notice-link.vo';
import type { NoticeSubject } from '@work/domain/value-objects/notice-subject.vo';
import type { NoticeWording } from '@work/domain/value-objects/notice-wording.vo';
import type { TeamStanding } from '@work/domain/value-objects/team-standing.vo';

interface NoticeState {
  readonly id: NoticeId;
  readonly workspaceId: WorkspaceId;
  // Null for a notice about the whole workspace: it goes to the owners and admins of the workspace, and to no team.
  readonly teamId: TeamId | null;
  readonly addressee: UserId | null;
  readonly form: NoticeForm;
  readonly subject: NoticeSubject;
  readonly link: NoticeLink;
  readonly externalLink: NoticeExternalLink | null;
  readonly wording: NoticeWording;
  // True when Spotlight resolves the notice once its cause ends, such as a host outage. Then no person resolves or reopens it.
  readonly autoResolve: boolean;
  // The cause's own times, for a notice shown again each time its cause comes back: when it last came back, and when it last ended. Spotlight orders the notice's comebacks and resolves by these, never by when it handled them.
  readonly causeSince: Date | null;
  readonly causeEndedAt: Date | null;
  readonly createdAt: Date;
  readonly resolvedAt: Date | null;
  readonly version: number;
}

const latestOf = (a: Date | null, b: Date): Date =>
  a !== null && a.getTime() >= b.getTime() ? a : b;

export interface NoticeAudience {
  readonly addressee: UserId;
  readonly unaddressed: boolean;
}

// How a person stands to a notice: on the team of a team notice, or as an admin or not of the workspace, for a notice about the whole workspace.
export type NoticeStanding =
  | { readonly kind: 'team'; readonly team: TeamStanding }
  | { readonly kind: 'workspace'; readonly isAdmin: boolean };

// What a person needs to know of a notice to resolve or reopen it.
export interface NoticeResolution {
  readonly resolvedAt: Date | null;
  readonly autoResolve: boolean;
}

// A notice about the whole workspace has no addressee: every owner and admin gets it.
const checkedAudience = (
  teamId: TeamId | null,
  addressee: UserId | null,
): void => {
  if (teamId === null && addressee !== null) {
    throw new InvalidNoticeError(
      'about the whole workspace goes to its admins, not to one person',
    );
  }
};

export class Notice extends EventRecorder {
  private constructor(private readonly state: NoticeState) {
    super();
  }

  static create(input: {
    id: NoticeId;
    workspaceId: WorkspaceId;
    teamId: TeamId | null;
    addressee: UserId | null;
    form: NoticeForm;
    subject: NoticeSubject;
    link: NoticeLink;
    externalLink: NoticeExternalLink | null;
    wording: NoticeWording;
    autoResolve: boolean;
    causeSince: Date | null;
    at: Date;
  }): Notice {
    checkedAudience(input.teamId, input.addressee);

    const created = new Notice({
      ...input,
      causeEndedAt: null,
      createdAt: input.at,
      resolvedAt: null,
      version: 0,
    });
    created.record(
      new NoticeRaised(
        created.state.id,
        created.state.workspaceId,
        created.state.teamId,
        created.state.addressee,
        input.at,
      ),
    );

    return created;
  }

  // A notice about the whole workspace always reaches its admins. A team notice needs its team, and its addressee on it.
  static deliverable(input: {
    aboutWorkspace: boolean;
    teamExists: boolean;
    addressee: UserId | null;
    addresseeSeesTeam: boolean;
  }): boolean {
    return (
      input.aboutWorkspace ||
      (input.teamExists &&
        (input.addressee === null || input.addresseeSeesTeam))
    );
  }

  static reopenable(resolvedAt: Date | null): boolean {
    return resolvedAt !== null;
  }

  // A person acts on a team notice who acts on the tasks of its team, and on a notice about the whole workspace who is an owner or admin of it.
  static assertActedOnBy(standing: NoticeStanding, unseen: () => Error): void {
    if (standing.kind === 'team') {
      standing.team.assertActsOnTasks(unseen);
    } else if (!standing.isAdmin) {
      throw unseen();
    }
  }

  private static actsOn(standing: NoticeStanding): boolean {
    return standing.kind === 'team'
      ? standing.team.actsOnTasks
      : standing.isAdmin;
  }

  // A person resolves an open notice that does not resolve itself.
  static resolvableBy(
    standing: NoticeStanding,
    notice: NoticeResolution,
  ): boolean {
    return (
      Notice.actsOn(standing) &&
      !notice.autoResolve &&
      notice.resolvedAt === null
    );
  }

  // A person reopens a resolved notice that does not resolve itself. Reopened, such a notice would stay open with nobody to resolve it.
  static reopenableBy(
    standing: NoticeStanding,
    notice: NoticeResolution,
  ): boolean {
    return (
      Notice.actsOn(standing) &&
      !notice.autoResolve &&
      Notice.reopenable(notice.resolvedAt)
    );
  }

  // What an agent asks comes from a chat of its team, so only who reads those chats sees it.
  private static comesFromTeamChat(form: NoticeForm): boolean {
    return form === 'asked';
  }

  // What an agent asked the whole team before a person joined was for the people of then. What it asks a person by name always reaches them.
  private static askedInTime(input: {
    readonly teamId: string;
    readonly addressee: UserId | null;
    readonly teamsJoined: ReadonlyMap<string, Date>;
    readonly raisedAt: Date;
  }): boolean {
    const joinedAt = input.teamsJoined.get(input.teamId);

    return (
      joinedAt !== undefined &&
      (input.addressee !== null || input.raisedAt >= joinedAt)
    );
  }

  // A person's inbox shows a team notice addressed to them, or to the team, of a team they see, and a notice about the whole workspace to its owners and admins.
  static shownTo(input: {
    readonly form: NoticeForm;
    readonly teamId: string | null;
    readonly addressee: UserId | null;
    readonly person: UserId;
    readonly teamsSeen: ReadonlySet<string>;
    // And since when.
    readonly teamsJoined: ReadonlyMap<string, Date>;
    readonly raisedAt: Date;
    readonly isAdmin: boolean;
  }): boolean {
    const { teamId } = input;

    if (teamId === null) {
      return input.isAdmin;
    }

    return (
      Notice.addressedTo(input.addressee, input.person) &&
      (Notice.comesFromTeamChat(input.form)
        ? Notice.askedInTime({ ...input, teamId })
        : input.teamsSeen.has(teamId))
    );
  }

  // What it is about goes on, and Spotlight resolves it once that ends: a person who read it has not settled it. One that a person reopened after its cause ended has nothing left to end.
  static ongoing(notice: {
    readonly autoResolve: boolean;
    readonly causeSince: Date | null;
    readonly causeEndedAt: Date | null;
    readonly resolvedAt: Date | null;
  }): boolean {
    return (
      notice.resolvedAt === null &&
      (notice.autoResolve || notice.causeSince !== null) &&
      !Notice.causeEnded(notice)
    );
  }

  private static causeEnded(notice: {
    readonly causeSince: Date | null;
    readonly causeEndedAt: Date | null;
  }): boolean {
    const { causeSince, causeEndedAt } = notice;

    return (
      causeEndedAt !== null &&
      (causeSince === null || causeEndedAt.getTime() >= causeSince.getTime())
    );
  }

  static unread(resolvedAt: Date | null): boolean {
    return resolvedAt === null;
  }

  static rehydrate(state: NoticeState): Notice {
    if (state.teamId === null && state.addressee !== null) {
      throw new InconsistentStateError(
        'notice',
        'is about the whole workspace but has an addressee',
      );
    }

    if (state.version < 0) {
      throw new InconsistentStateError('notice', 'has a negative version');
    }

    if (state.resolvedAt && state.resolvedAt < state.createdAt) {
      throw new InconsistentStateError(
        'notice',
        'was resolved before it was created',
      );
    }

    return new Notice(state);
  }

  get id(): NoticeId {
    return this.state.id;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get teamId(): TeamId | null {
    return this.state.teamId;
  }

  get addressee(): UserId | null {
    return this.state.addressee;
  }

  get form(): NoticeForm {
    return this.state.form;
  }

  get subject(): NoticeSubject {
    return this.state.subject;
  }

  get link(): NoticeLink {
    return this.state.link;
  }

  get externalLink(): NoticeExternalLink | null {
    return this.state.externalLink;
  }

  get wording(): NoticeWording {
    return this.state.wording;
  }

  get autoResolve(): boolean {
    return this.state.autoResolve;
  }

  get causeSince(): Date | null {
    return this.state.causeSince;
  }

  get causeEndedAt(): Date | null {
    return this.state.causeEndedAt;
  }

  get createdAt(): Date {
    return this.state.createdAt;
  }

  get resolvedAt(): Date | null {
    return this.state.resolvedAt;
  }

  get version(): number {
    return this.state.version;
  }

  static audienceOf(person: UserId): NoticeAudience {
    return { addressee: person, unaddressed: true };
  }

  static addressedTo(addressee: UserId | null, person: UserId): boolean {
    const audience = Notice.audienceOf(person);

    return addressee
      ? addressee.equals(audience.addressee)
      : audience.unaddressed;
  }

  isFor(person: UserId): boolean {
    return Notice.addressedTo(this.state.addressee, person);
  }

  readBy(standing: NoticeStanding): boolean {
    return (
      !Notice.comesFromTeamChat(this.state.form) ||
      (standing.kind === 'team' && standing.team.readsTeamChats)
    );
  }

  get openToTeam(): boolean {
    return (
      this.state.teamId !== null &&
      this.state.addressee === null &&
      Notice.unread(this.state.resolvedAt)
    );
  }

  // A person resolves the notice. A notice that resolves itself refuses this.
  resolveByPerson(at: Date): Notice {
    this.assertChangedByPerson();

    return this.settled(at, null);
  }

  // Spotlight resolves the notice, for example when the cause of a notice that resolves itself ends. EndedAt: when the cause ended, when known. An end from before its cause last came back leaves it open. So does one at an unknown time once the cause is known to have ended: a person reopened the notice after that.
  resolve(at: Date, endedAt: Date | null): Notice {
    return endedAt === null && Notice.causeEnded(this.state)
      ? this
      : this.settled(at, endedAt);
  }

  private settled(at: Date, endedAt: Date | null): Notice {
    const { causeSince, causeEndedAt, createdAt, resolvedAt } = this.state;
    const endsLater =
      endedAt !== null &&
      (causeEndedAt === null || endedAt.getTime() > causeEndedAt.getTime());

    if (resolvedAt !== null) {
      if (!endsLater) {
        return this;
      }

      const ended = new Notice({ ...this.state, causeEndedAt: endedAt });
      ended.inheritEvents(this);
      return ended;
    }

    if (
      endedAt !== null &&
      causeSince !== null &&
      endedAt.getTime() < causeSince.getTime()
    ) {
      return this;
    }

    const resolved = new Notice({
      ...this.state,
      resolvedAt: latestOf(createdAt, at),
      causeEndedAt: endsLater ? endedAt : causeEndedAt,
    });
    resolved.inheritEvents(this);
    resolved.record(
      new NoticeResolved(
        this.state.id,
        this.state.workspaceId,
        this.state.addressee,
        at,
      ),
    );

    return resolved;
  }

  // The cause of a notice that Spotlight resolves came back at cameBackAt, or another one joined it. A notice whose cause ended before then, or that a person resolved before then, is raised again: open, unread, with the wording and links of now. An open notice takes the wording and links of now too, as it is about what goes on now, and stays the notice it was: nobody is told again, and it keeps its time. A return no later than the cause last ended or came back, such as a late or repeated one, changes nothing.
  cameBack(as: {
    readonly link: NoticeLink;
    readonly externalLink: NoticeExternalLink | null;
    readonly wording: NoticeWording;
    readonly autoResolve: boolean;
    readonly cameBackAt: Date;
    readonly at: Date;
  }): Notice {
    const { causeSince, causeEndedAt, resolvedAt } = this.state;

    if (!this.state.autoResolve && causeSince === null) {
      return this;
    }

    if (resolvedAt === null) {
      if (
        causeSince !== null &&
        as.cameBackAt.getTime() <= causeSince.getTime()
      ) {
        return this;
      }

      const kept = new Notice({
        ...this.state,
        link: as.link,
        externalLink: as.externalLink,
        wording: as.wording,
        autoResolve: as.autoResolve,
        causeSince: as.cameBackAt,
      });
      kept.inheritEvents(this);
      return kept;
    }

    const last =
      causeSince === null ? causeEndedAt : latestOf(causeEndedAt, causeSince);

    if (last !== null && as.cameBackAt.getTime() <= last.getTime()) {
      return this;
    }

    const raised = new Notice({
      ...this.state,
      link: as.link,
      externalLink: as.externalLink,
      wording: as.wording,
      autoResolve: as.autoResolve,
      causeSince: as.cameBackAt,
      createdAt: as.at,
      resolvedAt: null,
    });
    raised.inheritEvents(this);
    raised.record(
      new NoticeRaised(
        raised.state.id,
        raised.state.workspaceId,
        raised.state.teamId,
        raised.state.addressee,
        as.at,
      ),
    );

    return raised;
  }

  // Only a person reopens a notice, so a notice that resolves itself refuses this.
  reopen(at: Date): Notice {
    this.assertChangedByPerson();

    if (!Notice.reopenable(this.state.resolvedAt)) {
      return this;
    }

    const reopened = new Notice({ ...this.state, resolvedAt: null });
    reopened.inheritEvents(this);
    reopened.record(
      new NoticeReopened(
        reopened.state.id,
        reopened.state.workspaceId,
        reopened.state.teamId,
        reopened.state.addressee,
        at,
      ),
    );

    return reopened;
  }

  private assertChangedByPerson(): void {
    if (this.state.autoResolve) {
      throw new NoticeAutoResolveError(this.state.id.value);
    }
  }
}
