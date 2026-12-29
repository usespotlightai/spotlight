import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { InboxRequestAsksChanged } from '@work/domain/events/inbox-request-asks-changed.event';
import { InboxRequestMarkedRead } from '@work/domain/events/inbox-request-marked-read.event';
import { InboxRequestOpened } from '@work/domain/events/inbox-request-opened.event';
import { InboxRequestReopened } from '@work/domain/events/inbox-request-reopened.event';
import { InboxRequestResolved } from '@work/domain/events/inbox-request-resolved.event';
import type { ConversationStanding } from '@work/domain/services/conversation-audience';
import { InboxRequestAsks } from '@work/domain/value-objects/inbox-request-asks.vo';
import {
  INBOX_REQUEST_FORMS,
  type InboxRequestForm,
} from '@work/domain/value-objects/inbox-request-form';
import type { InboxRequestId } from '@work/domain/value-objects/inbox-request-id.vo';
import { InboxRequestRead } from '@work/domain/value-objects/inbox-request-read.vo';
import type { InboxRequestSubject } from '@work/domain/value-objects/inbox-request-subject.vo';
import type { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import type { TeamStanding } from '@work/domain/value-objects/team-standing.vo';

export type InboxRequestAccess = 'seesTasks' | 'actsOnTasks';

export interface InboxRequestVisibility {
  readonly form: InboxRequestForm;
  readonly viewer: UserId;
  readonly assignee: UserId | null;
  readonly team: TeamStanding;
  readonly actors: TeamActors;
}

export interface InboxRequestAudience {
  readonly assignee: UserId;
  readonly unassigned: boolean;
  readonly formsForTeamActors: readonly InboxRequestForm[];
}

// Each server has its own clock, so one that is behind can say a time before the one that the next change has to follow.
const notBefore = (earliest: Date, at: Date): Date =>
  at < earliest ? earliest : at;

export class InboxRequest extends EventRecorder {
  private constructor(
    readonly id: InboxRequestId,
    readonly workspaceId: WorkspaceId,
    readonly taskId: TaskId,
    readonly form: InboxRequestForm,
    readonly about: InboxRequestSubject,
    readonly asks: InboxRequestAsks,
    readonly createdAt: Date,
    readonly openedAt: Date,
    readonly reads: readonly InboxRequestRead[],
    readonly resolvedAt: Date | null,
    readonly resolvedByAPerson: boolean,
    readonly version: number,
  ) {
    super();
  }

  static create(input: {
    id: InboxRequestId;
    workspaceId: WorkspaceId;
    taskId: TaskId;
    form: InboxRequestForm;
    about: InboxRequestSubject;
    asks?: InboxRequestAsks;
    /** When the newest question was made, where that is known. */
    newestAt?: Date;
    now: Date;
  }): InboxRequest {
    const openedAt = notBefore(input.newestAt ?? input.now, input.now);
    const created = new InboxRequest(
      input.id,
      input.workspaceId,
      input.taskId,
      input.form,
      input.about,
      input.asks ?? InboxRequestAsks.ONE,
      input.now,
      openedAt,
      [],
      null,
      false,
      0,
    );
    created.record(
      new InboxRequestOpened(
        created.id,
        created.workspaceId,
        created.taskId,
        openedAt,
      ),
    );

    return created;
  }

  static rehydrate(input: {
    id: InboxRequestId;
    workspaceId: WorkspaceId;
    taskId: TaskId;
    form: InboxRequestForm;
    about: InboxRequestSubject;
    asks: InboxRequestAsks;
    createdAt: Date;
    openedAt: Date;
    reads: readonly InboxRequestRead[];
    resolvedAt: Date | null;
    resolvedByAPerson: boolean;
    version: number;
  }): InboxRequest {
    if (input.version < 0) {
      throw new InconsistentStateError(
        'inbox request',
        'has a negative version',
      );
    }

    if (input.openedAt < input.createdAt) {
      throw new InconsistentStateError(
        'inbox request',
        'was opened before it was created',
      );
    }

    if (input.resolvedByAPerson && !input.resolvedAt) {
      throw new InconsistentStateError(
        'inbox request',
        'was resolved by a person while it is open',
      );
    }

    if (input.resolvedAt && input.resolvedAt < input.openedAt) {
      throw new InconsistentStateError(
        'inbox request',
        'was resolved before it was opened',
      );
    }

    if (input.reads.some((each) => each.at < input.openedAt)) {
      throw new InconsistentStateError(
        'inbox request',
        'was read before it was opened',
      );
    }

    if (
      new Set(input.reads.map((each) => each.by.value)).size !==
      input.reads.length
    ) {
      throw new InconsistentStateError(
        'inbox request',
        'was read twice by the same person',
      );
    }

    return new InboxRequest(
      input.id,
      input.workspaceId,
      input.taskId,
      input.form,
      input.about,
      input.asks,
      input.createdAt,
      input.openedAt,
      input.reads,
      input.resolvedAt,
      input.resolvedByAPerson,
      input.version,
    );
  }

  static reopenable(resolvedAt: Date | null): boolean {
    return resolvedAt !== null;
  }

  static assertActedOnBy(team: TeamStanding, unseen: () => Error): void {
    team.assertActsOnTasks(unseen);
  }

  static resolvableBy(team: TeamStanding, resolvedAt: Date | null): boolean {
    return team.actsOnTasks && resolvedAt === null;
  }

  static reopenableBy(team: TeamStanding, resolvedAt: Date | null): boolean {
    return team.actsOnTasks && InboxRequest.reopenable(resolvedAt);
  }

  // Reopening a task's item brings back what a person resolved, not what
  // was settled where it was asked, such as an alert that recovered.
  static reopensWithItem(
    team: TeamStanding,
    resolved: { readonly at: Date | null; readonly byAPerson: boolean },
  ): boolean {
    return resolved.byAPerson && InboxRequest.reopenableBy(team, resolved.at);
  }

  static requiredAccess(form: InboxRequestForm): InboxRequestAccess {
    switch (form) {
      case 'memories':
      case 'task-proposals':
        return 'seesTasks';
      case 'alert':
        return 'actsOnTasks';
    }
  }

  static audienceOf(viewer: UserId): InboxRequestAudience {
    return {
      assignee: viewer,
      unassigned: true,
      formsForTeamActors: INBOX_REQUEST_FORMS.filter(
        (form) => InboxRequest.requiredAccess(form) === 'actsOnTasks',
      ),
    };
  }

  static visibleTo(visibility: InboxRequestVisibility): boolean {
    const audience = InboxRequest.audienceOf(visibility.viewer);

    if (audience.formsForTeamActors.includes(visibility.form)) {
      return visibility.team.actsOnTasks;
    }

    const assignee = visibility.actors.assigneeWhoCounts(visibility.assignee);

    return assignee
      ? assignee.equals(audience.assignee)
      : audience.unassigned && visibility.team.seesTasks;
  }

  static standingOf(
    visibility: InboxRequestVisibility,
  ): ConversationStanding | null {
    const assignee = visibility.actors.assigneeWhoCounts(visibility.assignee);

    if (assignee?.equals(visibility.viewer)) {
      return 'assignee';
    }

    const forTheTeam =
      InboxRequest.requiredAccess(visibility.form) === 'actsOnTasks'
        ? visibility.team.actsOnTasks
        : visibility.team.takesTasks;

    return assignee === null && forTheTeam ? 'team' : null;
  }

  // Whoever can settle an open request is told of it. Others only find it in their inbox.
  static waitsFor(
    visibility: InboxRequestVisibility,
    resolvedAt: Date | null,
  ): boolean {
    return (
      InboxRequest.visibleTo(visibility) &&
      InboxRequest.resolvableBy(visibility.team, resolvedAt)
    );
  }

  // It is shown to the viewer only because the assignee of its task cannot act.
  static standsIn(visibility: InboxRequestVisibility): boolean {
    return (
      InboxRequest.requiredAccess(visibility.form) !== 'actsOnTasks' &&
      visibility.actors.standInFor(visibility.assignee)
    );
  }

  static unread(seen: {
    readonly readAt: Date | null;
    readonly resolvedAt: Date | null;
  }): boolean {
    return seen.readAt === null && seen.resolvedAt === null;
  }

  get open(): boolean {
    return this.resolvedAt === null;
  }

  unreadBy(viewer: UserId): boolean {
    return InboxRequest.unread({
      readAt: this.reads.find((each) => each.by.equals(viewer))?.at ?? null,
      resolvedAt: this.resolvedAt,
    });
  }

  // Who reads it has seen the question that opened it, so the read is not before that one.
  readBy(viewer: UserId, now: Date): InboxRequest {
    if (!this.unreadBy(viewer)) {
      return this;
    }

    const at = notBefore(this.openedAt, now);
    const read = this.with({
      reads: [...this.reads, InboxRequestRead.of({ by: viewer, at })],
    });

    read.record(
      new InboxRequestMarkedRead(
        this.id,
        this.workspaceId,
        this.taskId,
        viewer,
      ),
    );

    return read;
  }

  // While it is open, the asker can say how many questions are left; an
  // answered one does not count as new again.
  stillAsks(asks: InboxRequestAsks): InboxRequest {
    if (!this.open || this.asks.equals(asks)) {
      return this;
    }

    const changed = this.with({ asks });

    changed.record(
      new InboxRequestAsksChanged(this.id, this.workspaceId, this.taskId),
    );

    return changed;
  }

  // What a person closed comes back for a question they have not seen: one made after they closed it, or more questions than it showed. An open one becomes unread for whoever read it before the newest question was made.
  asksAgain(asks: InboxRequestAsks, newestAt: Date, now: Date): InboxRequest {
    if (!this.resolvedAt) {
      return this.dropsReadsBefore(newestAt).stillAsks(asks);
    }

    if (
      this.resolvedByAPerson &&
      newestAt <= this.resolvedAt &&
      !asks.exceeds(this.asks)
    ) {
      return this;
    }

    return this.reopen(notBefore(newestAt, now)).stillAsks(asks);
  }

  // It counts as opened when the question that made it unread was made, so that the inbox announces it again.
  private dropsReadsBefore(newestAt: Date): InboxRequest {
    const reads = this.reads.filter((each) => each.at >= newestAt);

    if (reads.length === this.reads.length) {
      return this;
    }

    const reopened = this.with({ reads, openedAt: newestAt });

    reopened.record(
      new InboxRequestReopened(
        this.id,
        this.workspaceId,
        this.taskId,
        newestAt,
      ),
    );

    return reopened;
  }

  settled(now: Date): InboxRequest {
    if (this.open) {
      return this.resolve(now);
    }

    return this.resolvedByAPerson
      ? this.with({ resolvedByAPerson: false })
      : this;
  }

  resolve(now: Date, byAPerson = false): InboxRequest {
    if (!this.open) {
      return this;
    }

    const resolvedAt = notBefore(this.openedAt, now);
    const resolved = this.with(
      { resolvedAt, resolvedByAPerson: byAPerson },
      (event) =>
        !(
          event instanceof InboxRequestOpened ||
          event instanceof InboxRequestReopened
        ),
    );

    resolved.record(
      new InboxRequestResolved(
        this.id,
        this.workspaceId,
        this.taskId,
        resolvedAt,
      ),
    );

    return resolved;
  }

  reopen(now: Date): InboxRequest {
    if (!this.resolvedAt) {
      return this;
    }

    const openedAt = notBefore(this.resolvedAt, now);
    const reopened = new InboxRequest(
      this.id,
      this.workspaceId,
      this.taskId,
      this.form,
      this.about,
      this.asks,
      this.createdAt,
      openedAt,
      [],
      null,
      false,
      this.version,
    );
    reopened.inheritEvents(this);
    reopened.record(
      new InboxRequestReopened(
        reopened.id,
        reopened.workspaceId,
        reopened.taskId,
        openedAt,
      ),
    );

    return reopened;
  }

  private with(
    change: {
      asks?: InboxRequestAsks;
      openedAt?: Date;
      reads?: readonly InboxRequestRead[];
      resolvedAt?: Date;
      resolvedByAPerson?: boolean;
    },
    keeps: (event: DomainEvent) => boolean = () => true,
  ): InboxRequest {
    const next = new InboxRequest(
      this.id,
      this.workspaceId,
      this.taskId,
      this.form,
      this.about,
      change.asks ?? this.asks,
      this.createdAt,
      change.openedAt ?? this.openedAt,
      change.reads ?? this.reads,
      change.resolvedAt ?? this.resolvedAt,
      change.resolvedByAPerson ?? this.resolvedByAPerson,
      this.version,
    );
    next.inheritEvents(this, keeps);

    return next;
  }
}
