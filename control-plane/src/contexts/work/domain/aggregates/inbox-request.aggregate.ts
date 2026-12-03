import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { EventOf } from '@shared-kernel/domain/lifecycle';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { InboxRequestMarkedRead } from '@work/domain/events/inbox-request-marked-read.event';
import { InboxRequestOpened } from '@work/domain/events/inbox-request-opened.event';
import { InboxRequestReopened } from '@work/domain/events/inbox-request-reopened.event';
import { InboxRequestResolved } from '@work/domain/events/inbox-request-resolved.event';
import {
  INBOX_REQUEST_LIFECYCLE,
  type InboxRequestStatus,
} from '@work/domain/lifecycles/inbox-request.lifecycle';
import type { ConversationStanding } from '@work/domain/services/conversation-audience';
import { InboxRequestAsks } from '@work/domain/value-objects/inbox-request-asks.vo';
import {
  INBOX_REQUEST_FORMS,
  type InboxRequestForm,
} from '@work/domain/value-objects/inbox-request-form';
import type { InboxRequestId } from '@work/domain/value-objects/inbox-request-id.vo';
import { InboxRequestRead } from '@work/domain/value-objects/inbox-request-read.vo';
import type { InboxRequestSubject } from '@work/domain/value-objects/inbox-request-subject.vo';
import type { TeamStanding } from '@work/domain/value-objects/team-standing.vo';

export type InboxRequestAccess = 'seesTasks' | 'actsOnTasks';

export interface InboxRequestVisibility {
  readonly form: InboxRequestForm;
  readonly viewer: UserId;
  readonly assignee: UserId | null;
  readonly team: TeamStanding;
}

export interface InboxRequestAudience {
  readonly assignee: UserId;
  readonly unassigned: boolean;
  readonly formsForTeamActors: readonly InboxRequestForm[];
}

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
    now: Date;
  }): InboxRequest {
    const created = new InboxRequest(
      input.id,
      input.workspaceId,
      input.taskId,
      input.form,
      input.about,
      input.asks ?? InboxRequestAsks.ONE,
      input.now,
      input.now,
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
        input.now,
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

  static statusOf(resolvedAt: Date | null): InboxRequestStatus {
    return resolvedAt === null ? 'open' : 'resolved';
  }

  static reopenable(resolvedAt: Date | null): boolean {
    return INBOX_REQUEST_LIFECYCLE.can(
      'reopen',
      InboxRequest.statusOf(resolvedAt),
    );
  }

  static assertActedOnBy(team: TeamStanding, unseen: () => Error): void {
    team.assertActsOnTasks(unseen);
  }

  static resolvableBy(team: TeamStanding, resolvedAt: Date | null): boolean {
    return (
      team.actsOnTasks &&
      INBOX_REQUEST_LIFECYCLE.can('resolve', InboxRequest.statusOf(resolvedAt))
    );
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

    return visibility.assignee
      ? visibility.assignee.equals(audience.assignee)
      : audience.unassigned && visibility.team.seesTasks;
  }

  static standingOf(
    visibility: InboxRequestVisibility,
  ): ConversationStanding | null {
    if (visibility.assignee?.equals(visibility.viewer)) {
      return 'assignee';
    }

    const forTheTeam =
      InboxRequest.requiredAccess(visibility.form) === 'actsOnTasks'
        ? visibility.team.actsOnTasks
        : visibility.team.takesTasks;

    return visibility.assignee === null && forTheTeam ? 'team' : null;
  }

  static unread(seen: {
    readonly readAt: Date | null;
    readonly resolvedAt: Date | null;
  }): boolean {
    return (
      seen.readAt === null && InboxRequest.statusOf(seen.resolvedAt) === 'open'
    );
  }

  get status(): InboxRequestStatus {
    return InboxRequest.statusOf(this.resolvedAt);
  }

  get open(): boolean {
    return this.status === 'open';
  }

  unreadBy(viewer: UserId): boolean {
    return InboxRequest.unread({
      readAt: this.reads.find((each) => each.by.equals(viewer))?.at ?? null,
      resolvedAt: this.resolvedAt,
    });
  }

  readBy(viewer: UserId, now: Date): InboxRequest {
    if (!this.unreadBy(viewer)) {
      return this;
    }

    const read = this.with({
      reads: [...this.reads, InboxRequestRead.of({ by: viewer, at: now })],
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
    return !this.open || this.asks.equals(asks) ? this : this.with({ asks });
  }

  asksAgain(asks: InboxRequestAsks, now: Date): InboxRequest {
    if (this.open) {
      return this.stillAsks(asks);
    }

    if (this.resolvedByAPerson && !asks.exceeds(this.asks)) {
      return this;
    }

    return this.reopen(now).stillAsks(asks);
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
    if (!INBOX_REQUEST_LIFECYCLE.can('resolve', this.status)) {
      return this;
    }

    const resolved = this.moved('resolve', () =>
      this.with(
        { resolvedAt: now, resolvedByAPerson: byAPerson },
        (event) =>
          !(
            event instanceof InboxRequestOpened ||
            event instanceof InboxRequestReopened
          ),
      ),
    );

    resolved.record(
      new InboxRequestResolved(this.id, this.workspaceId, this.taskId, now),
    );

    return resolved;
  }

  reopen(now: Date): InboxRequest {
    if (!INBOX_REQUEST_LIFECYCLE.can('reopen', this.status)) {
      return this;
    }

    const reopened = this.moved('reopen', () => {
      const next = new InboxRequest(
        this.id,
        this.workspaceId,
        this.taskId,
        this.form,
        this.about,
        this.asks,
        this.createdAt,
        now,
        [],
        null,
        false,
        this.version,
      );

      next.inheritEvents(this);

      return next;
    });

    reopened.record(
      new InboxRequestReopened(
        reopened.id,
        reopened.workspaceId,
        reopened.taskId,
        now,
      ),
    );

    return reopened;
  }

  private moved(
    event: EventOf<typeof INBOX_REQUEST_LIFECYCLE>,
    build: () => InboxRequest,
  ): InboxRequest {
    const to = INBOX_REQUEST_LIFECYCLE.next(event, this.status);
    const next = build();

    INBOX_REQUEST_LIFECYCLE.arrived(event, to, next.status);

    return next;
  }

  private with(
    change: {
      asks?: InboxRequestAsks;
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
      this.openedAt,
      change.reads ?? this.reads,
      change.resolvedAt ?? this.resolvedAt,
      change.resolvedByAPerson ?? this.resolvedByAPerson,
      this.version,
    );
    next.inheritEvents(this, keeps);

    return next;
  }
}
