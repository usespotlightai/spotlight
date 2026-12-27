import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { ChatMessage } from '@work/domain/entities/chat-message.entity';
import type { TaskProposal } from '@work/domain/entities/task-proposal.entity';
import { AgentChatOpened } from '@work/domain/events/agent-chat-opened.event';
import { ChatDeleted } from '@work/domain/events/chat-deleted.event';
import { ChatHeardFromTask } from '@work/domain/events/chat-heard-from-task.event';
import { ChatMarkedRead } from '@work/domain/events/chat-marked-read.event';
import { ChatMessageSent } from '@work/domain/events/chat-message-sent.event';
import { ChatMessagesAcknowledged } from '@work/domain/events/chat-messages-acknowledged.event';
import { ChatPullRequestOpened } from '@work/domain/events/chat-pull-request-opened.event';
import { ChatReopened } from '@work/domain/events/chat-reopened.event';
import { ChatResolved } from '@work/domain/events/chat-resolved.event';
import { ChatRunAssigned } from '@work/domain/events/chat-run-assigned.event';
import { ChatRunEnded } from '@work/domain/events/chat-run-ended.event';
import { ChatRunNotStarted } from '@work/domain/events/chat-run-not-started.event';
import { ChatStarted } from '@work/domain/events/chat-started.event';
import { ProposalAcceptanceFailed } from '@work/domain/events/proposal-acceptance-failed.event';
import { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import { ProposalBecameTask } from '@work/domain/events/proposal-became-task.event';
import { ProposalDismissed } from '@work/domain/events/proposal-dismissed.event';
import { ProposalRestored } from '@work/domain/events/proposal-restored.event';
import { ProposalsReplaced } from '@work/domain/events/proposals-replaced.event';
import { TaskProposed } from '@work/domain/events/task-proposed.event';
import { InvalidAttachmentError } from '@work/domain/exceptions/invalid-attachment.error';
import { InvalidChatTransitionError } from '@work/domain/exceptions/invalid-chat-transition.error';
import { MixedRunnerImagesError } from '@work/domain/exceptions/mixed-runner-images.error';
import { MixedWorkingCopyStoresError } from '@work/domain/exceptions/mixed-working-copy-stores.error';
import { NotTheChatStarterError } from '@work/domain/exceptions/not-the-chat-starter.error';
import { UnknownStationError } from '@work/domain/exceptions/unknown-station.error';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import { chatUnread } from '@work/domain/services/chat-inbox';
import { chatPlacementConflict } from '@work/domain/services/chat-placement';
import {
  type NumberedProposal,
  ProposalList,
} from '@work/domain/services/proposal-list';
import { TraceAccess } from '@work/domain/services/trace-access';
import type { AttachmentId } from '@work/domain/value-objects/attachment-id.vo';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { ChatMark } from '@work/domain/value-objects/chat-mark.vo';
import type { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import type { ChatPullRequest } from '@work/domain/value-objects/chat-pull-request.vo';
import type { ChatRefusal } from '@work/domain/value-objects/chat-refusal';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import type { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import type { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import type { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import type { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { ProposalPosition } from '@work/domain/value-objects/proposal-position.vo';
import { Resume } from '@work/domain/value-objects/resume.vo';
import type { TargetStation } from '@work/domain/value-objects/target-station.vo';
import type { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import type { TaskEnding } from '@work/domain/value-objects/task-ending.vo';
import type { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import type { TraceReference } from '@work/domain/value-objects/trace-reference.vo';
import { WorkingCopyRelease } from '@work/domain/value-objects/working-copy-release.vo';

export interface ChatRunEnding {
  readonly session: HarnessSession | null;
  readonly claimedBy: RunnerId | null;
  readonly lastWordsAt: Date | null;
  readonly endedAt: Date;
}

export interface ChatAfterRun {
  readonly chat: Chat;
  readonly followsUp: boolean;
}

export class Chat extends EventRecorder {
  private constructor(
    readonly id: ChatId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    // Null when no person started it.
    readonly startedBy: UserId | null,
    readonly scope: ChatScope,
    readonly title: ChatTitle,
    // Null until its agent has one.
    readonly harness: HarnessId | null,
    readonly model: HarnessModel | null,
    readonly effort: Effort | null,
    readonly repositories: readonly Repository[],
    readonly targetStation: TargetStation | null,
    readonly messages: readonly ChatMessage[],
    readonly marks: readonly ChatMark[],
    readonly currentRunId: RunId | null,
    readonly session: HarnessSession | null,
    readonly claimedBy: RunnerId | null,
    readonly createdAt: Date,
    readonly resolvedAt: Date | null,
    readonly readAt: Date | null,
    readonly reopenedAt: Date | null,
    readonly lastWordsAt: Date | null,
    readonly version: number,
  ) {
    super();
  }

  static start(input: {
    workspaceId: WorkspaceId;
    teamId: TeamId;
    startedBy: UserId;
    agent?: AgentId | null;
    harness: HarnessId;
    model?: HarnessModel | null;
    effort?: Effort | null;
    repositories?: readonly Repository[];
    body: ChatMessageBody;
    attachments?: readonly Attachment[];
    traces?: readonly TraceReference[];
    targetStation?: TargetStation | null;
    marks?: readonly ChatMark[];
    lines: readonly LineMap[];
    now: Date;
    newId: () => string;
  }): Chat {
    return Chat.begun(ChatScope.private(input.agent ?? null), input);
  }

  // A chat of an agent with its team, about one thing that somebody asked it in another service.
  static startThread(
    input: Omit<Parameters<typeof Chat.start>[0], 'agent'> & {
      agent: AgentId;
    },
  ): Chat {
    return Chat.begun(ChatScope.thread(input.agent), input);
  }

  private static begun(
    scope: ChatScope,
    input: Omit<Parameters<typeof Chat.start>[0], 'agent'>,
  ): Chat {
    Chat.assertNoForeignTraces(input.teamId, input.traces ?? []);
    Chat.assertNoForeignStation(input.teamId, input.targetStation ?? null);

    const repositories = Chat.distinct(input.repositories ?? []);

    switch (chatPlacementConflict(repositories, input.lines)) {
      case 'images':
        throw new MixedRunnerImagesError();
      case 'working-copies':
        throw new MixedWorkingCopyStoresError();
      case null:
        break;
    }

    const opening = ChatMessage.sent({
      position: MessagePosition.of(0),
      by: input.startedBy,
      body: input.body,
      attachments: input.attachments,
      traces: input.traces,
      at: input.now,
    });

    const chat = new Chat(
      ChatId.of(input.newId()),
      input.workspaceId,
      input.teamId,
      input.startedBy,
      scope,
      ChatTitle.openedWith(opening.body.value),
      input.harness,
      input.model ?? null,
      input.effort ?? null,
      repositories,
      input.targetStation ?? null,
      [opening],
      Chat.distinctMarks(input.marks ?? []),
      null,
      null,
      null,
      input.now,
      null,
      null,
      null,
      null,
      0,
    );

    chat.record(
      new ChatStarted(
        chat.id,
        chat.workspaceId,
        chat.teamId,
        input.startedBy,
        chat.reader,
        chat.createdAt,
      ),
    );

    return chat;
  }

  // The one chat of an agent with its whole team. The agent says hello in it before anybody writes.
  static openMain(input: {
    workspaceId: WorkspaceId;
    teamId: TeamId;
    agent: AgentId;
    title: ChatTitle;
    now: Date;
    newId: () => string;
  }): Chat {
    const chat = new Chat(
      ChatId.of(input.newId()),
      input.workspaceId,
      input.teamId,
      null,
      ChatScope.main(input.agent),
      input.title,
      null,
      null,
      null,
      [],
      null,
      [
        ChatMessage.greeting({
          position: MessagePosition.of(0),
          at: input.now,
        }),
      ],
      [],
      null,
      null,
      null,
      input.now,
      null,
      null,
      null,
      null,
      0,
    );

    chat.record(
      new AgentChatOpened(
        chat.id,
        chat.workspaceId,
        chat.teamId,
        input.agent,
        input.now,
      ),
    );

    return chat;
  }

  static rehydrate(input: {
    id: ChatId;
    workspaceId: WorkspaceId;
    teamId: TeamId;
    startedBy: UserId | null;
    scope?: ChatScope;
    title: ChatTitle;
    harness: HarnessId | null;
    model: HarnessModel | null;
    effort: Effort | null;
    repositories: readonly Repository[];
    targetStation?: TargetStation | null;
    messages: readonly ChatMessage[];
    marks?: readonly ChatMark[];
    currentRunId: RunId | null;
    session: HarnessSession | null;
    claimedBy: RunnerId | null;
    createdAt: Date;
    resolvedAt: Date | null;
    readAt: Date | null;
    reopenedAt: Date | null;
    lastWordsAt?: Date | null;
    version: number;
  }): Chat {
    const scope = input.scope ?? ChatScope.private();

    if (!scope.isShared && input.startedBy === null) {
      throw new InconsistentStateError('chat', 'is private but nobody’s');
    }

    if (
      input.messages.some((message, place) => message.position.value !== place)
    ) {
      throw new InconsistentStateError('chat', 'has a gap in its messages');
    }

    if (input.version < 0) {
      throw new InconsistentStateError('chat', 'has a negative version');
    }

    if (
      Chat.distinct(input.repositories).length !== input.repositories.length
    ) {
      throw new InconsistentStateError('chat', 'names a repository twice');
    }

    if (input.resolvedAt && input.resolvedAt < input.createdAt) {
      throw new InconsistentStateError('chat', 'was resolved before it began');
    }

    return new Chat(
      input.id,
      input.workspaceId,
      input.teamId,
      input.startedBy,
      scope,
      input.title,
      input.harness,
      input.model,
      input.effort,
      input.repositories,
      input.targetStation ?? null,
      input.messages,
      input.marks ?? [],
      input.currentRunId,
      input.session,
      input.claimedBy,
      input.createdAt,
      input.resolvedAt,
      input.readAt,
      input.reopenedAt,
      input.lastWordsAt ?? null,
      input.version,
    );
  }

  private static distinctMarks(
    marks: readonly ChatMark[],
  ): readonly ChatMark[] {
    const finding = marks.filter((each) => each.finds);
    const ambient = marks.filter(
      (each) =>
        !each.finds && !finding.some((other) => other.mark.equals(each.mark)),
    );

    return [...finding, ...ambient].filter(
      (each, at, all) =>
        all.findIndex((other) => other.mark.equals(each.mark)) === at,
    );
  }

  private static distinct(
    repositories: readonly Repository[],
  ): readonly Repository[] {
    return repositories.filter(
      (each, at) =>
        repositories.findIndex((other) => other.equals(each)) === at,
    );
  }

  isOf(teamId: TeamId): boolean {
    return this.teamId.equals(teamId);
  }

  get running(): boolean {
    return this.currentRunId !== null;
  }

  get keepsNoLiveWorkingCopy(): boolean {
    return this.resolvedAt !== null && !this.running;
  }

  // The one person who can read it. Null when its team can.
  private get reader(): UserId | null {
    return this.scope.isShared ? null : this.startedBy;
  }

  // The person the current run acts for. Nobody, when it answers several people or none.
  get requester(): UserId | null {
    if (!this.scope.isShared) {
      return this.startedBy;
    }

    const runId = this.currentRunId;
    const authors = this.messages.flatMap((message) =>
      runId && message.author && message.wasAcknowledgedBy(runId)
        ? [message.author]
        : [],
    );
    const first = firstOf(authors) ?? null;

    return first && authors.every((each) => each.equals(first)) ? first : null;
  }

  resolve(by: UserId, at: Date): Chat {
    this.assertTakesPart(by);

    if (this.scope.isMain) {
      throw new InvalidChatTransitionError(
        `Chat ${this.id.value} is the main chat of an agent. It has no end.`,
      );
    }

    return this.resolvedAt ? this : this.resolvedAs(at);
  }

  reopen(by: UserId, at: Date): Chat {
    this.assertTakesPart(by);

    if (!this.resolvedAt) {
      return this;
    }

    return this.with({ reopenedAt: at }).notResolvedFrom(at);
  }

  // The only way back from resolved, so none goes without its event.
  private notResolvedFrom(at: Date): Chat {
    if (!this.resolvedAt) {
      return this;
    }

    const open = this.with({ resolvedAt: null });

    open.record(new ChatReopened(this.id, this.workspaceId, this.reader, at));

    return open;
  }

  markRead(by: UserId, at: Date): Chat {
    this.assertTakesPart(by);

    if (!this.answeredWithNothingToDecide && !this.unread) {
      return this;
    }

    const read = this.answeredWithNothingToDecide
      ? this.resolvedKeepingItsWorkingCopy(at)
      : this.with({ readAt: at });

    read.record(new ChatMarkedRead(this.id, this.workspaceId, this.reader, at));

    return read;
  }

  private get answeredWithNothingToDecide(): boolean {
    const answeredAt = this.lastAcknowledgedAt;

    return (
      !this.scope.isShared &&
      answeredAt !== null &&
      this.resolvedAt === null &&
      !this.running &&
      this.nothingWaits &&
      !this.proposals.some(({ proposal }) => proposal.awaitsTask) &&
      !this.messages.some((message) => message.kind === 'opened') &&
      (this.reopenedAt === null || this.reopenedAt < answeredAt)
    );
  }

  private get lastAcknowledgedAt(): Date | null {
    const acknowledgedAt = this.messages.flatMap((message) =>
      message.acknowledgedAt ? [message.acknowledgedAt.getTime()] : [],
    );

    return acknowledgedAt.length === 0
      ? null
      : new Date(Math.max(...acknowledgedAt));
  }

  get unread(): boolean {
    const noticedAt = this.messages
      .filter((message) => message.isNewsTo(this.reader))
      .map((message) => message.at.getTime());

    return chatUnread({
      readAt: this.readAt,
      lastNoticeAt:
        noticedAt.length === 0 ? null : new Date(Math.max(...noticedAt)),
    });
  }

  hasCurrentRun(runId: RunId): boolean {
    return this.currentRunId?.equals(runId) ?? false;
  }

  get wantsFollowUp(): boolean {
    return !this.running && this.waitsForRun;
  }

  private get waitsForRun(): boolean {
    return this.messages.some((message) => message.waitsForRun);
  }

  get unacknowledged(): readonly ChatMessage[] {
    return this.messages.filter((message) => message.unacknowledged);
  }

  pendingFor(runId: RunId): readonly ChatMessage[] {
    return this.hasCurrentRun(runId) && this.waitsForRun
      ? this.unacknowledged
      : [];
  }

  toolRefusal(declared: DeclaredTool): ChatRefusal | null {
    return declared.approval
      ? { kind: 'approval-needs-a-task', tool: declared.tool }
      : null;
  }

  connectionAskRefusal(providedBy: string): ChatRefusal {
    return { kind: 'connection-needs-a-task', providedBy };
  }

  get allAttachments(): readonly Attachment[] {
    return this.messages.flatMap((message) => message.attachments);
  }

  get sharedAttachments(): readonly Attachment[] {
    return this.messages
      .filter((message) => message.kind === 'message')
      .flatMap((message) => message.attachments);
  }

  attachmentsOf(ids: readonly AttachmentId[]): readonly Attachment[] {
    const distinct = ids.filter(
      (id, at) => ids.findIndex((each) => each.equals(id)) === at,
    );

    return distinct.map((id) => {
      const found = this.sharedAttachments.find((each) => each.id.equals(id));

      if (!found) {
        throw new InvalidAttachmentError(
          `${id.value} is not attached to chat ${this.id.value}`,
        );
      }

      return found;
    });
  }

  messagesAt(positions: readonly MessagePosition[]): readonly ChatMessage[] {
    return this.messages.filter((message) =>
      positions.some((position) => position.equals(message.position)),
    );
  }

  repositoryNamed(name: string): Repository | null {
    return (
      this.repositories.find(
        (each) => each.name === name || each.value === name,
      ) ?? null
    );
  }

  get fromChannel(): boolean {
    return this.marks.length > 0;
  }

  // The team whose connection carries its words to the other service.
  get channelTeam(): TeamId {
    return firstOf(this.marks.flatMap((each) => each.via ?? [])) ?? this.teamId;
  }

  get proposals(): readonly NumberedProposal[] {
    return this.messages
      .flatMap((message) => (message.proposal ? [message.proposal] : []))
      .map((proposal, at) => ({ number: at + 1, proposal }));
  }

  get openProposals(): readonly NumberedProposal[] {
    return this.proposals.filter((each) => each.proposal.isOpen);
  }

  addMessage(input: {
    by: UserId;
    body: ChatMessageBody;
    attachments?: readonly Attachment[];
    traces?: readonly TraceReference[];
    model?: HarnessModel | null;
    effort?: Effort | null;
    at: Date;
  }): Chat {
    this.assertTakesPart(input.by);
    Chat.assertNoForeignTraces(this.teamId, input.traces ?? []);

    const position = this.nextPosition;
    const sent = this.with({
      messages: [...this.messages, ChatMessage.sent({ ...input, position })],
      ...(this.scope.agent === null && {
        model: input.model,
        effort: input.effort,
      }),
    }).notResolvedFrom(input.at);

    sent.record(
      new ChatMessageSent(
        this.id,
        this.workspaceId,
        position,
        input.by,
        this.reader,
      ),
    );

    return sent;
  }

  mayOpenPullRequestFrom(runId: RunId, named: string | null): Repository {
    if (!this.hasCurrentRun(runId)) {
      throw new InvalidChatTransitionError(
        `Run ${runId.value} no longer works chat ${this.id.value}.`,
      );
    }

    const chosen = (named?.trim() ?? '') || null;
    const repository =
      chosen !== null
        ? this.repositoryNamed(chosen)
        : this.repositories.length === 1
          ? (this.repositories[0] ?? null)
          : null;

    if (!repository) {
      throw new InvalidChatTransitionError(
        chosen !== null
          ? `Chat ${this.id.value} has no checkout of ${chosen}. Its repositories are: ${this.repositories.map((each) => each.value).join(', ') || 'none'}.`
          : `Chat ${this.id.value} has ${this.repositories.length === 0 ? 'no repository' : 'more than one repository'}. Name the repository of the change with --repository.`,
      );
    }

    return repository;
  }

  get pullRequests(): readonly ChatPullRequest[] {
    return this.messages.flatMap((message) =>
      message.pullRequest ? [message.pullRequest] : [],
    );
  }

  openedPullRequest(input: {
    runId: RunId;
    title: string;
    repository: Repository;
    pullRequest: ChatPullRequest;
    at: Date;
  }): Chat {
    if (!this.repositories.some((each) => each.equals(input.repository))) {
      throw new InvalidChatTransitionError(
        `${input.repository.value} is not a repository of chat ${this.id.value}.`,
      );
    }

    if (
      this.pullRequests.some((each) => each.url.equals(input.pullRequest.url))
    ) {
      return this;
    }

    const opened = this.with({
      messages: [
        ...this.messages,
        ChatMessage.opened({ ...input, position: this.nextPosition }),
      ],
    });
    opened.record(
      new ChatPullRequestOpened(
        this.id,
        this.workspaceId,
        this.reader,
        input.pullRequest.task,
      ),
    );

    return opened;
  }

  heard(input: {
    task: TaskId;
    body: ChatMessageBody;
    wakes: boolean;
    at: Date;
  }): Chat {
    const noted = this.with({
      messages: [
        ...this.messages,
        ChatMessage.happened({ ...input, position: this.nextPosition }),
      ],
    });
    const told = input.wakes ? noted.notResolvedFrom(input.at) : noted;

    told.record(
      new ChatHeardFromTask(this.id, this.workspaceId, this.reader, input.task),
    );

    return told;
  }

  // The next run reads it. A task ends at one moment, so the same ending is heard once.
  heardEnding(ending: TaskEnding, at: Date): Chat {
    const known = this.messages.some(
      (message) =>
        message.taskEnding?.equals(ending) === true &&
        message.at.getTime() === at.getTime(),
    );

    if (known) {
      return this;
    }

    const told = this.with({
      messages: [
        ...this.messages,
        ChatMessage.taskEnded({ position: this.nextPosition, ending, at }),
      ],
    });

    told.record(
      new ChatHeardFromTask(
        this.id,
        this.workspaceId,
        this.reader,
        ending.task,
      ),
    );

    return told;
  }

  // An agent's chat takes what the agent has now. Another harness cannot continue the session.
  assignRun(runId: RunId, at: Date, setup: ChatSetup | null = null): Chat {
    if (this.running) {
      throw new InvalidChatTransitionError(
        `Chat ${this.id.value} already has a run in progress.`,
      );
    }

    const continues =
      setup === null ||
      this.harness === null ||
      this.harness.equals(setup.harness);
    const assigned = this.with({
      ...(setup && {
        harness: setup.harness,
        model: setup.model,
        effort: setup.effort,
        repositories: setup.repositories,
      }),
      ...(!continues && { session: null, claimedBy: null }),
      currentRunId: runId,
      messages: this.messages.map((message) => message.acknowledge(runId, at)),
    });

    assigned.record(
      new ChatRunAssigned(
        this.id,
        this.workspaceId,
        this.reader,
        runId,
        this.unacknowledged.map((message) => message.position),
      ),
    );

    return assigned;
  }

  runFailed(runId: RunId, reason: ChatMessageBody, at: Date): Chat {
    if (!this.hasCurrentRun(runId)) {
      return this;
    }

    return this.with({
      messages: [
        ...this.messages,
        ChatMessage.failed({ position: this.nextPosition, runId, reason, at }),
      ],
    });
  }

  runEndedWithoutSession(runId: RunId): Chat {
    if (!this.hasCurrentRun(runId)) {
      return this;
    }

    const ended = this.releasedFrom(runId);

    ended.record(
      new ChatRunEnded(this.id, this.workspaceId, this.reader, runId, false),
    );

    return ended;
  }

  runNotStarted(runId: RunId): Chat {
    if (!this.hasCurrentRun(runId)) {
      return this;
    }

    const next = this.releasedFrom(runId);

    next.record(
      new ChatRunNotStarted(this.id, this.workspaceId, this.reader, runId),
    );

    return next;
  }

  private releasedFrom(runId: RunId): Chat {
    return this.with({
      currentRunId: null,
      messages: this.messages.map((message) =>
        message.wasAcknowledgedBy(runId) ? message.unacknowledge() : message,
      ),
    });
  }

  runEnded(runId: RunId, ending: ChatRunEnding): ChatAfterRun {
    if (!this.hasCurrentRun(runId)) {
      return { chat: this, followsUp: false };
    }

    if (!ending.session) {
      return { chat: this.runEndedWithoutSession(runId), followsUp: false };
    }

    const recorded = this.endRun(runId)
      .recordSession(ending.session, ending.claimedBy)
      .with({ lastWordsAt: ending.lastWordsAt ?? this.lastWordsAt })
      .resolutionAfter(runId, ending);

    recorded.record(
      new ChatRunEnded(this.id, this.workspaceId, this.reader, runId, true),
    );

    return { chat: recorded, followsUp: recorded.wantsFollowUp };
  }

  private resolutionAfter(runId: RunId, ending: ChatRunEnding): Chat {
    const proposed = this.messages.some((message) => message.proposedIn(runId));

    if (
      proposed &&
      this.nothingWaits &&
      this.resolvedSince(ending.lastWordsAt)
    ) {
      return this;
    }

    return this.resolvedAt
      ? this.with({ reopenedAt: ending.endedAt }).notResolvedFrom(
          ending.endedAt,
        )
      : this;
  }

  private resolvedSince(lastWordsAt: Date | null): boolean {
    return (
      this.resolvedAt !== null &&
      (lastWordsAt === null || this.resolvedAt >= lastWordsAt)
    );
  }

  private get nothingWaits(): boolean {
    return this.openProposals.length === 0 && !this.waitsForRun;
  }

  private resolvedOnceAnswered(at: Date): Chat {
    const answered =
      !this.scope.isShared &&
      this.nothingWaits &&
      this.proposals.some(({ proposal }) => proposal.becameTask);

    if (!answered) {
      return this;
    }

    return this.resolvedAt
      ? this.with({ resolvedAt: at, readAt: at })
      : this.resolvedAs(at);
  }

  private resolvedKeepingItsWorkingCopy(at: Date): Chat {
    return this.with({ resolvedAt: at, readAt: at });
  }

  private resolvedAs(at: Date): Chat {
    const resolved = this.with({ resolvedAt: at, readAt: at });

    resolved.record(
      new ChatResolved(this.id, this.workspaceId, this.reader, at),
    );

    return resolved;
  }

  private endRun(runId: RunId): Chat {
    return this.currentRunId?.equals(runId)
      ? this.with({ currentRunId: null })
      : this;
  }

  private recordSession(
    session: HarnessSession,
    claimedBy: RunnerId | null,
  ): Chat {
    return this.with({ session, claimedBy });
  }

  acknowledgeUpTo(runId: RunId, position: MessagePosition, at: Date): Chat {
    if (!this.hasCurrentRun(runId)) {
      return this;
    }

    const messages = this.messages.map((message) =>
      message.position.isAtOrBefore(position)
        ? message.acknowledge(runId, at)
        : message,
    );

    if (messages.every((message, index) => message === this.messages[index])) {
      return this;
    }

    const acknowledged = this.with({ messages });

    acknowledged.record(
      new ChatMessagesAcknowledged(
        this.id,
        this.workspaceId,
        this.reader,
        runId,
        position,
      ),
    );

    return acknowledged;
  }

  stoppableBy(by: UserId): RunId {
    this.assertTakesPart(by);

    if (!this.currentRunId) {
      throw new InvalidChatTransitionError(
        `Chat ${this.id.value} has no run in progress. There is nothing to stop.`,
      );
    }

    return this.currentRunId;
  }

  resume(): Resume {
    return Resume.of({
      session: this.session,
    });
  }

  propose(input: {
    runId: RunId;
    placement: ProposalPlacement;
    title: TaskTitle;
    description: TaskDescription | null;
    base: Branch | null;
    attachments?: readonly Attachment[];
    replaces?: readonly number[];
    blockedBy?: readonly number[];
    blockedByTasks?: readonly TaskId[];
    at: Date;
  }): Chat {
    const position = this.proposalPositionFor(input.runId);
    const replaced = this.replacedBy(
      input.replaces ?? [],
      ProposalPosition.of(position.value),
      input.at,
    );
    const message = ChatMessage.propose({
      ...input,
      position,
      blockedBy: ProposalList.positionsOf(
        replaced.chat.proposals,
        input.blockedBy ?? [],
      ),
    });
    const proposed = replaced.chat
      .with({ messages: [...replaced.chat.messages, message] })
      .notResolvedFrom(input.at);

    if (replaced.positions.length > 0) {
      proposed.record(
        new ProposalsReplaced(
          this.id,
          this.workspaceId,
          this.reader,
          replaced.positions,
          message.position,
        ),
      );
    }

    proposed.record(
      new TaskProposed(
        this.id,
        this.workspaceId,
        this.reader,
        message.position,
        input.runId,
      ),
    );

    return proposed;
  }

  private replacedBy(
    numbers: readonly number[],
    by: ProposalPosition,
    at: Date,
  ): { chat: Chat; positions: MessagePosition[] } {
    const replaced = ProposalList.replacedBy(this.proposals, numbers, by, at);

    return {
      chat: replaced.reduce<Chat>(
        (chat, proposal) => chat.replaceProposal(proposal),
        this,
      ),
      positions: replaced.map((proposal) =>
        MessagePosition.of(proposal.position.value),
      ),
    };
  }

  proposalPositionFor(runId: RunId): MessagePosition {
    if (!this.currentRunId?.equals(runId)) {
      throw new InvalidChatTransitionError(
        `Only the run working chat ${this.id.value} can propose tasks.`,
      );
    }

    return this.nextPosition;
  }

  proposalAt(position: MessagePosition): TaskProposal {
    const proposal = this.messages[position.value]?.proposal;

    if (!proposal) {
      throw new InvalidChatTransitionError(
        `Chat ${this.id.value} has no proposal at that message.`,
      );
    }

    return proposal;
  }

  accept(position: MessagePosition, by: UserId, at: Date): Chat {
    this.assertTakesPart(by);

    const proposal = this.proposalAt(position).accept(at);
    const blockedBy = ProposalList.blockersOf(this.proposals, proposal);
    const next = this.replaceProposal(proposal);

    next.record(
      new ProposalAccepted(
        ProposalOrigin.inChat({ chatId: this.id, position }),
        this.workspaceId,
        proposal.placement,
        proposal.title,
        proposal.description,
        proposal.base,
        this.messages[position.value]?.attachments ?? [],
        by,
        blockedBy,
      ),
    );

    return next;
  }

  proposalBecame(position: MessagePosition, taskId: TaskId, at: Date): Chat {
    const became = this.replaceProposal(
      this.proposalAt(position).createdAs(taskId, at),
    );
    const resolved = became.resolvedOnceAnswered(at);

    resolved.record(
      new ProposalBecameTask(
        this.id,
        this.workspaceId,
        this.reader,
        position,
        taskId,
      ),
    );

    return resolved;
  }

  recordAcceptanceFailure(position: MessagePosition, at: Date): Chat {
    const accepted = this.proposalAt(position);

    if (!accepted.awaitsTask) {
      return this;
    }

    const proposal = this.replaceProposal(accepted.reopen());
    const reopened = proposal.resolvedAt
      ? proposal.with({ reopenedAt: at }).notResolvedFrom(at)
      : proposal;

    reopened.record(
      new ProposalAcceptanceFailed(
        this.id,
        this.workspaceId,
        this.reader,
        position,
      ),
    );

    return reopened;
  }

  dismiss(position: MessagePosition, by: UserId, at: Date): Chat {
    this.assertTakesPart(by);

    const next = this.replaceProposal(
      this.proposalAt(position).dismiss(at),
    ).resolvedOnceAnswered(at);

    next.record(
      new ProposalDismissed(this.id, this.workspaceId, this.reader, position),
    );

    return next;
  }

  restoreProposal(position: MessagePosition, by: UserId, at: Date): Chat {
    this.assertTakesPart(by);

    const proposal = this.replaceProposal(this.proposalAt(position).restore());
    const restored = proposal.resolvedAt
      ? proposal.with({ reopenedAt: at }).notResolvedFrom(at)
      : proposal;

    restored.record(
      new ProposalRestored(this.id, this.workspaceId, this.reader, position),
    );

    return restored;
  }

  private get nextPosition(): MessagePosition {
    return MessagePosition.of(this.messages.length);
  }

  private static assertNoForeignTraces(
    teamId: TeamId,
    traces: readonly TraceReference[],
  ): void {
    const foreign = traces.find(
      (each) => !TraceAccess.sameTeam(teamId, each.teamId),
    );

    if (foreign) {
      throw new UnknownTaskError(foreign.taskId.value);
    }
  }

  private static assertNoForeignStation(
    teamId: TeamId,
    targetStation: TargetStation | null,
  ): void {
    if (targetStation && !targetStation.teamId.equals(teamId)) {
      throw new UnknownStationError(targetStation.stationId.value);
    }
  }

  get workingCopyRelease(): WorkingCopyRelease {
    return this.session
      ? WorkingCopyRelease.held()
      : WorkingCopyRelease.since(this.createdAt);
  }

  isStartedBy(by: UserId): boolean {
    return this.startedBy?.equals(by) ?? false;
  }

  // Who is on the team is not known here: the application lets only its members at a shared chat.
  private assertTakesPart(by: UserId): void {
    if (!this.scope.isShared && !this.isStartedBy(by)) {
      throw new NotTheChatStarterError(this.id.value);
    }
  }

  private replaceProposal(proposal: TaskProposal): Chat {
    return this.with({
      messages: this.messages.map((message) =>
        message.position.value === proposal.position.value
          ? message.withProposal(proposal)
          : message,
      ),
    });
  }

  private with(part: {
    scope?: ChatScope;
    harness?: HarnessId | null;
    repositories?: readonly Repository[];
    lastWordsAt?: Date | null;
    model?: HarnessModel | null;
    effort?: Effort | null;
    messages?: readonly ChatMessage[];
    currentRunId?: RunId | null;
    session?: HarnessSession | null;
    claimedBy?: RunnerId | null;
    resolvedAt?: Date | null;
    readAt?: Date | null;
    reopenedAt?: Date | null;
  }): Chat {
    const next = new Chat(
      this.id,
      this.workspaceId,
      this.teamId,
      this.startedBy,
      part.scope ?? this.scope,
      this.title,
      part.harness !== undefined ? part.harness : this.harness,
      part.model !== undefined ? part.model : this.model,
      part.effort !== undefined ? part.effort : this.effort,
      part.repositories ?? this.repositories,
      this.targetStation,
      part.messages ?? this.messages,
      this.marks,
      part.currentRunId !== undefined ? part.currentRunId : this.currentRunId,
      part.session !== undefined ? part.session : this.session,
      part.claimedBy !== undefined ? part.claimedBy : this.claimedBy,
      this.createdAt,
      part.resolvedAt !== undefined ? part.resolvedAt : this.resolvedAt,
      part.readAt !== undefined ? part.readAt : this.readAt,
      part.reopenedAt !== undefined ? part.reopenedAt : this.reopenedAt,
      part.lastWordsAt !== undefined ? part.lastWordsAt : this.lastWordsAt,
      this.version,
    );

    next.inheritEvents(this);

    return next;
  }

  // Its agent was deleted. The person keeps the chat.
  withoutAgent(): Chat {
    return this.scope.isShared || this.scope.agent === null
      ? this
      : this.with({ scope: ChatScope.private() });
  }

  deleted(): Chat {
    const gone = this.with({ currentRunId: null });

    gone.record(
      new ChatDeleted(
        this.id,
        this.workspaceId,
        this.reader,
        this.teamId,
        this.currentRunId,
      ),
    );

    return gone;
  }

  equals(other: Chat): boolean {
    return this.id.equals(other.id);
  }
}
