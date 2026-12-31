import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  ChatMessage,
  WRITTEN_BY_A_PERSON,
} from '@work/domain/entities/chat-message.entity';
import type { TaskProposal } from '@work/domain/entities/task-proposal.entity';
import { AgentChatOpened } from '@work/domain/events/agent-chat-opened.event';
import { AgentWoken } from '@work/domain/events/agent-woken.event';
import { ChatApprovalAsked } from '@work/domain/events/chat-approval-asked.event';
import { ChatApprovalDecided } from '@work/domain/events/chat-approval-decided.event';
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
import { ChatWakeUpMissed } from '@work/domain/events/chat-wake-up-missed.event';
import { ProposalAcceptanceFailed } from '@work/domain/events/proposal-acceptance-failed.event';
import { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import { ProposalBecameTask } from '@work/domain/events/proposal-became-task.event';
import { ProposalDismissed } from '@work/domain/events/proposal-dismissed.event';
import { ProposalRestored } from '@work/domain/events/proposal-restored.event';
import { ProposalsReplaced } from '@work/domain/events/proposals-replaced.event';
import { TaskProposed } from '@work/domain/events/task-proposed.event';
import { InvalidAttachmentError } from '@work/domain/exceptions/invalid-attachment.error';
import { InvalidChatTransitionError } from '@work/domain/exceptions/invalid-chat-transition.error';
import { InvalidTaskProposalError } from '@work/domain/exceptions/invalid-task-proposal.error';
import { MixedRunnerImagesError } from '@work/domain/exceptions/mixed-runner-images.error';
import { MixedWorkingCopyStoresError } from '@work/domain/exceptions/mixed-working-copy-stores.error';
import { NotTheChatStarterError } from '@work/domain/exceptions/not-the-chat-starter.error';
import { UnknownChatApprovalError } from '@work/domain/exceptions/unknown-chat-approval.error';
import { UnknownStationError } from '@work/domain/exceptions/unknown-station.error';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import { chatUnread } from '@work/domain/services/chat-inbox';
import { chatPlacementConflict } from '@work/domain/services/chat-placement';
import {
  type NumberedProposal,
  ProposalList,
} from '@work/domain/services/proposal-list';
import { SessionRenewal } from '@work/domain/services/session-renewal';
import { TraceAccess } from '@work/domain/services/trace-access';
import type { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import type { ApprovalIntent } from '@work/domain/value-objects/approval-intent.vo';
import type { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import type { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import {
  Approval,
  type ApprovalDecision,
  type ApprovalEdits,
} from '@work/domain/value-objects/approval.vo';
import type { AttachmentId } from '@work/domain/value-objects/attachment-id.vo';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import {
  ANSWER_TASK,
  PROPOSE_TASK,
  START_TASK,
} from '@work/domain/value-objects/built-in-tools';
import type { ChatApprovalCheck } from '@work/domain/value-objects/chat-approval-check';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { ChatMark } from '@work/domain/value-objects/chat-mark.vo';
import type { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import type { ChatPullRequest } from '@work/domain/value-objects/chat-pull-request.vo';
import type { ChatRefusal } from '@work/domain/value-objects/chat-refusal';
import {
  ChatRenewal,
  type RenewalReason,
} from '@work/domain/value-objects/chat-renewal.vo';
import type { ChatRunPurpose } from '@work/domain/value-objects/chat-run-purpose';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import type { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import type { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';
import type { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import type { DismissalReason } from '@work/domain/value-objects/dismissal-reason.vo';
import type { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import type { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import type { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { ProposalPosition } from '@work/domain/value-objects/proposal-position.vo';
import {
  onlyPauses,
  type RequestedChange,
} from '@work/domain/value-objects/requested-change';
import { Resume } from '@work/domain/value-objects/resume.vo';
import type { SessionSize } from '@work/domain/value-objects/session-size.vo';
import type { SkippedLook } from '@work/domain/value-objects/skipped-look.vo';
import type { TargetStation } from '@work/domain/value-objects/target-station.vo';
import type { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import type { TaskEnding } from '@work/domain/value-objects/task-ending.vo';
import type { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import type { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import type { TraceReference } from '@work/domain/value-objects/trace-reference.vo';
import type { UnattendedLimit } from '@work/domain/value-objects/unattended-limit';
import { WorkingCopyRelease } from '@work/domain/value-objects/working-copy-release.vo';

export interface ChatRunEnding {
  readonly session: HarnessSession | null;
  readonly claimedBy: RunnerId | null;
  readonly lastWordsAt: Date | null;
  readonly endedAt: Date;
  // By a person.
  readonly stopped?: boolean;
}

export interface ChatAfterRun {
  readonly chat: Chat;
  readonly followsUp: boolean;
}

interface ChatCleared {
  readonly chat: Chat;
  readonly check: ChatApprovalCheck;
}

/** The agent of a proposal, and whether text from outside led to that. */
export interface Proposer {
  readonly agent: AgentId;
  readonly fromOutside: boolean;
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
    // Why it has a run. Null when it has none.
    readonly purpose: ChatRunPurpose | null,
    // Why the run in progress renews the session.
    readonly renewingFor: RenewalReason | null,
    readonly sessionSize: SessionSize | null,
    readonly lastRunEndedAt: Date | null,
    // Its agent was to wake up here while it was paused, or near or at its ceiling. The main chat needs no such mark.
    readonly missedWakeUp: boolean,
    readonly version: number,
  ) {
    super();
  }

  static start(input: {
    workspaceId: WorkspaceId;
    teamId: TeamId;
    startedBy: UserId;
    agent: AgentId;
    harness: HarnessId;
    model?: HarnessModel | null;
    effort?: Effort | null;
    repositories?: readonly Repository[];
    body: ChatMessageBody;
    attachments?: readonly Attachment[];
    traces?: readonly TraceReference[];
    targetStation?: TargetStation | null;
    marks?: readonly ChatMark[];
    timeZone?: string | null;
    lines: readonly LineMap[];
    now: Date;
    newId: () => string;
  }): Chat {
    return Chat.begun(ChatScope.private(input.agent), input);
  }

  // A chat of an agent with its team about one thing: a message of its main chat, or what somebody asked it in another service.
  static startThread(
    input: Parameters<typeof Chat.start>[0] & {
      startedFrom?: MessagePosition | null;
      // The message it starts from. Without one, its first message names it.
      about?: string | null;
    },
  ): Chat {
    return Chat.begun(
      ChatScope.thread(input.agent, input.startedFrom ?? null),
      input,
      input.about ?? null,
    );
  }

  private static begun(
    scope: ChatScope,
    input: Omit<Parameters<typeof Chat.start>[0], 'agent'>,
    about: string | null = null,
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
      timeZone: input.timeZone,
      at: input.now,
    });

    const chat = new Chat(
      ChatId.of(input.newId()),
      input.workspaceId,
      input.teamId,
      input.startedBy,
      scope,
      ChatTitle.openedWith(about ?? opening.body.words),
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
      null,
      null,
      null,
      null,
      false,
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

  // A side chat of the team about one question of a task, or else about something that happened outside, whose text can come from anybody.
  static openThread(input: {
    id: ChatId;
    workspaceId: WorkspaceId;
    teamId: TeamId;
    agent: AgentId;
    question?: TaskQuestion | null;
    title: ChatTitle;
    now: Date;
  }): Chat {
    const chat = Chat.opened(
      input,
      input.question
        ? ChatScope.threadFor(input.agent, input.question)
        : ChatScope.thread(input.agent),
      [],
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

  // A chat that no person started.
  private static opened(
    input: {
      id: ChatId;
      workspaceId: WorkspaceId;
      teamId: TeamId;
      title: ChatTitle;
      now: Date;
    },
    scope: ChatScope,
    messages: readonly ChatMessage[],
  ): Chat {
    return new Chat(
      input.id,
      input.workspaceId,
      input.teamId,
      null,
      scope,
      input.title,
      null,
      null,
      null,
      [],
      null,
      messages,
      [],
      null,
      null,
      null,
      input.now,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      false,
      0,
    );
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
    const chat = Chat.opened(
      { ...input, id: ChatId.of(input.newId()) },
      ChatScope.main(input.agent),
      [
        ChatMessage.greeting({
          position: MessagePosition.of(0),
          at: input.now,
        }),
      ],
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
    scope: ChatScope;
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
    purpose?: ChatRunPurpose | null;
    renewingFor?: RenewalReason | null;
    sessionSize?: SessionSize | null;
    lastRunEndedAt?: Date | null;
    missedWakeUp?: boolean;
    version: number;
  }): Chat {
    const { scope } = input;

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
      input.currentRunId ? (input.purpose ?? 'answering') : null,
      input.renewingFor ?? null,
      input.sessionSize ?? null,
      input.lastRunEndedAt ?? null,
      input.missedWakeUp ?? false,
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

  // The person the current run acts for. Nobody, when it answers several people or none, started by itself, or
  // follows text from outside.
  get requester(): UserId | null {
    if (
      (this.running && this.purpose !== 'answering') ||
      this.followsTextFromOutside
    ) {
      return null;
    }

    if (!this.scope.isShared) {
      return this.startedBy;
    }

    return this.currentRunId ? this.askerOf(this.currentRunId) : null;
  }

  // The person that a run acts for, also after another one took its place.
  requesterOf(runId: RunId): UserId | null {
    if (this.hasCurrentRun(runId)) {
      return this.requester;
    }

    if (this.wakeUpOf(runId)) {
      return null;
    }

    if (this.scope.isShared) {
      return this.askerOf(runId);
    }

    return this.askersOf(runId).length === 0 ? null : this.startedBy;
  }

  // The one person whose messages a run read. Null when it read those of several, or of nobody.
  askerOf(runId: RunId): UserId | null {
    const askers = this.askersOf(runId);

    return askers.length === 1 ? (firstOf(askers) ?? null) : null;
  }

  askersOf(runId: RunId): readonly UserId[] {
    const authors = this.messages.flatMap((message) =>
      message.author && message.wasAcknowledgedBy(runId)
        ? [message.author]
        : [],
    );

    return authors.filter(
      (each, at) => authors.findIndex((other) => other.equals(each)) === at,
    );
  }

  // Who asks for this change of a task in the message that a run names. Beside text from outside nobody can tell whether the
  // agent does what the person says or what that text says. So there the work can only pause. The session of a chat keeps
  // such text, so one quote limits a chat for good. Only the main chat, which never ends, is limited just in the run that
  // its message came to. A thread shows its agent the message of the main chat that it started from.
  changeAskedIn(
    message: MessagePosition,
    runId: RunId,
    change: RequestedChange,
    startedFrom: ChatMessage | null,
  ): { readonly kind: 'asked'; readonly by: UserId } | ChatRefusal {
    const read = this.messages.filter(
      (each) => each.author !== null && each.wasAcknowledgedBy(runId),
    );
    const by = read.find((each) => each.position.equals(message))?.author;

    if (!by) {
      return {
        kind: 'not-asked-there',
        read: read.map((each) => each.position),
      };
    }

    const quoting = this.scope.isMain ? read : this.messages;
    const besideTextFromOutside =
      this.hasReadTextFromOutside ||
      startedFrom?.bringsTextFromOutside === true ||
      quoting.some((each) => each.body.quotesOthers);

    return besideTextFromOutside && !onlyPauses(change)
      ? { kind: 'only-pauses-beside-text-from-outside', change }
      : { kind: 'asked', by };
  }

  // Whoever else the run in progress works for when somebody writes to it.
  othersWaitingBeside(message: ChatMessage): readonly UserId[] {
    const { author } = message;

    return author && this.currentRunId
      ? this.askersOf(this.currentRunId).filter((each) => !each.equals(author))
      : [];
  }

  // Whether a run only said hello to the team.
  greetedIn(runId: RunId): boolean {
    return (
      this.askersOf(runId).length === 0 &&
      this.messages.some(
        (message) =>
          message.kind === 'greeting' && message.wasAcknowledgedBy(runId),
      )
    );
  }

  // Why the current run can do nothing in the name of a person. Null when it can.
  get actingRefusal(): ChatRefusal | null {
    return this.requester
      ? null
      : {
          kind: 'acts-for-nobody',
          because:
            this.purpose === 'answering'
              ? 'several-people'
              : 'started-by-itself',
        };
  }

  resolve(by: UserId, at: Date): Chat {
    this.assertTakesPart(by);

    if (this.scope.isMain) {
      throw new InvalidChatTransitionError(
        `Chat ${this.id.value} is the main chat of an agent. It has no end.`,
      );
    }

    if (this.resolvedAt) {
      return this;
    }

    // Whoever resolves the thread of a question no longer wants it kept open.
    return (
      this.scope.standsInForMain ? this.with({ reopenedAt: null }) : this
    ).resolvedAs(at);
  }

  reopen(by: UserId, at: Date): Chat {
    this.assertTakesPart(by);

    if (!this.resolvedAt) {
      return this;
    }

    return this.with({ reopenedAt: at }).notResolvedFrom(at);
  }

  // Not because somebody asked for the chat itself. The thread of a question keeps only when a person did, as it stays open
  // from then on.
  private openedAgain(at: Date): Chat {
    return (
      this.scope.standsInForMain ? this : this.with({ reopenedAt: at })
    ).notResolvedFrom(at);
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
    const joining = this.joiningRun;

    return this.hasCurrentRun(runId) &&
      joining.some((message) => message.waitsForRun)
      ? joining
      : [];
  }

  // What the run in progress still takes. One that reads text from outside stays closed to people.
  private get joiningRun(): readonly ChatMessage[] {
    return this.purpose === 'summarizing' || this.followsTextFromOutside
      ? []
      : this.unacknowledged.filter((message) => message.takenBy('answering'));
  }

  // Whether a person waits for the run in progress: they wrote in the chat, or tagged the agent on a task. A run that nobody waits for lets
  // all other work go first.
  get waitedForByAPerson(): boolean {
    return (
      this.purpose === 'answering' ||
      this.unacknowledged.some((message) => message.kind === 'message') ||
      this.wakeUpsAhead.some((wakeUp) => wakeUp.answersAPerson)
    );
  }

  // Whether the run in progress answers what a task asked, or a wake-up for that waits behind it.
  get waitedForByAQuestion(): boolean {
    return this.wakeUpsAhead.some((wakeUp) => wakeUp.answersAQuestion);
  }

  // The one that the run in progress works on, and those that wait behind it, as behind a summary.
  private get wakeUpsAhead(): readonly ChatWakeUp[] {
    return [
      this.currentWakeUp,
      ...this.unacknowledged.map((message) => message.wakeUp),
    ].filter((wakeUp) => wakeUp !== null);
  }

  // Whether the queued run in progress must make room for a person who waits behind it. A session that is full must be summarized first, also
  // for a person: then only the first who writes moves the run forward.
  get delaysAPerson(): boolean {
    const waiting = this.unacknowledged.filter(
      (message) => message.kind === 'message',
    ).length;

    return (
      (this.purpose === 'waking' && waiting > 0) ||
      (this.purpose === 'summarizing' &&
        (this.renewingFor === 'quiet' ? waiting > 0 : waiting === 1))
    );
  }

  // Something happened that its agent has not read, and that starts no run by itself.
  get holdsNews(): boolean {
    return this.messages.some((message) => message.isNewsToAgent);
  }

  // Nobody wrote what the run in progress works on.
  get actsOnItsOwn(): boolean {
    return (
      this.currentRunId !== null &&
      this.askersOf(this.currentRunId).length === 0
    );
  }

  // What the run in progress woke up for.
  get currentWakeUp(): ChatWakeUp | null {
    const runId = this.currentRunId;

    return runId && this.purpose === 'waking' ? this.wakeUpOf(runId) : null;
  }

  wakeUpOf(runId: RunId): ChatWakeUp | null {
    return (
      this.messages.find(
        (message) => message.wakeUp && message.wasAcknowledgedBy(runId),
      )?.wakeUp ?? null
    );
  }

  // Whether the run in progress has only text from outside to go by. The session keeps that text, so this is so for
  // each later run too, until a person asks for something: that run works for them, with their access.
  get followsTextFromOutside(): boolean {
    return this.actsOnItsOwn && this.hasReadTextFromOutside;
  }

  // Whether its agent has read text from outside here that still limits a run that nobody asked for, also while there is
  // none. A note that waits doesn't count, as no run can know it. A wake-up from outside counts from the start.
  get hasReadTextFromOutside(): boolean {
    return this.hasWokenFromOutside || this.toldFromOutsideSinceAPerson;
  }

  // Until when the run in progress finds what was said in the agent's other chats, and what was proposed to the team. Null
  // when it finds all of it. A question's thread takes over the limit of the main chat when it opens. Later the main chat,
  // or the thread of another question, can read text from outside, speak of it and propose tasks because of it. A run here
  // that nobody asked for would find that without a limit.
  get findsFromElsewhereUntil(): Date | null {
    return this.scope.standsInForMain && this.actsOnItsOwn
      ? this.createdAt
      : null;
  }

  // Whether text from outside leads to what its run does now.
  get isLedFromOutside(): boolean {
    return this.followsTextFromOutside || this.hasWokenFromOutside;
  }

  private get hasWokenFromOutside(): boolean {
    return this.messages.some(
      (message) => message.wakeUp?.fromOutside === true,
    );
  }

  // Whether a run that starts here by itself would have only such text to go by. It would also read what waits.
  get wouldFollowTextFromOutside(): boolean {
    return (
      this.hasReadTextFromOutside ||
      this.messages.some(
        (message) => message.tellsFromOutside && message.unacknowledged,
      )
    );
  }

  // It looks back at tasks of the team that nobody asked it about. A person who writes to the run lifts this.
  get onlyLooksBack(): boolean {
    return this.actsOnItsOwn && (this.currentWakeUp?.onlyLooksBack ?? false);
  }

  // A plan that waits for text from outside has a chat of its own. A task tells its text in the chat that the team
  // uses, where the agent's other work goes on as before once it read what a person wrote after that text. People go
  // first, so what they wrote after it can be read before it. And what they wrote before it can be read after it, when
  // that text started no run. What no run read yet shows in the next session, so it counts too.
  private get toldFromOutsideSinceAPerson(): boolean {
    const read = this.messages.flatMap((message) =>
      message.acknowledgedAt ? [{ message, at: message.acknowledgedAt }] : [],
    );
    const byPeople = read.filter(({ message }) => message.author !== null);

    return read.some(
      (told) =>
        told.message.tellsFromOutside &&
        !byPeople.some(
          (said) =>
            said.at > told.at &&
            told.message.position.isAtOrBefore(said.message.position),
        ),
    );
  }

  // It still makes a call that a person approved.
  toolRefusal(declared: DeclaredTool): ChatRefusal | null {
    if (
      declared.readOnly ||
      this.approverOf(declared.tool) ||
      declared.tool.equals(PROPOSE_TASK) ||
      declared.tool.equals(START_TASK)
    ) {
      return null;
    }

    const limit = this.limit;

    if (limit === 'only-answers' && declared.tool.equals(ANSWER_TASK)) {
      return null;
    }

    if (limit === 'only-answers') {
      return {
        kind: limit,
        tool: declared.tool,
        onlyGivesAView: this.currentWakeUp?.givesAView === true,
      };
    }

    return limit ? { kind: limit, tool: declared.tool } : null;
  }

  // The agent looks after a task that it proposed because of text from outside. Its thread for a question of that task
  // is limited like the chat that proposed it, but it may answer.
  private get onlyAnswers(): boolean {
    return (
      this.scope.standsInForMain &&
      this.messages.some((message) => message.wakeUp?.onlyAnswers === true)
    );
  }

  // The question of that task that it speaks of here. Null where that is whatever the task asks now.
  questionOf(task: TaskId): NotePosition | null {
    const own = this.scope.question;

    return own?.task.equals(task) ? own.ask : null;
  }

  // The request of that task that people decide on, where the run in progress is for what the agent thinks of it.
  viewedIn(task: TaskId): NotePosition | null {
    return this.currentWakeUp?.givesAView === true
      ? this.questionOf(task)
      : null;
  }

  // Why the run in progress may not do this to the task, which now asks that. Taking a task over would make it the
  // agent's to answer with all its tools, and only a person decides that. An answer from a question's thread is for that
  // question, so it must not land on a newer one of the same task.
  answerRefusal(
    task: TaskId,
    how: 'answer' | 'pass-on' | 'take-over',
    asked: NotePosition | null,
  ): ChatRefusal | null {
    const own = this.scope.question;

    if (!own) {
      return null;
    }

    if (
      this.limit === 'only-answers' &&
      (how === 'take-over' || !own.task.equals(task))
    ) {
      return {
        kind: 'answers-one-task',
        task: own.task,
        onlyGivesAView: this.viewedIn(own.task) !== null,
      };
    }

    return how === 'answer' &&
      asked &&
      own.task.equals(task) &&
      !own.ask.equals(asked)
      ? { kind: 'asks-something-newer', task }
      : null;
  }

  // Whether the run in progress gets the tool. A person can still join a run that looks back, and then it needs its tools for them. Until
  // then each call is refused.
  offers(declared: DeclaredTool): boolean {
    const refusal = this.toolRefusal(declared);

    return refusal === null || refusal.kind === 'only-looks-back';
  }

  // Why the run in progress may only read and propose. With 'only-answers' it may also answer the task that its thread is
  // for, or pass it on.
  get limit(): UnattendedLimit | null {
    if (this.followsTextFromOutside) {
      return this.onlyAnswers ? 'only-answers' : 'woken-from-outside';
    }

    return this.onlyLooksBack ? 'only-looks-back' : null;
  }

  // Which limit holds for a push. After text from outside a run may go on with its own pull request, but one that looks
  // back may not, so that one comes first where both hold.
  get pushLimit(): UnattendedLimit | null {
    return this.onlyLooksBack ? 'only-looks-back' : this.limit;
  }

  // Who approved a call of the tool that it did not make yet. A run that acts for nobody makes that one call as them.
  approverOf(tool: Tool): UserId | null {
    return this.approverNamed(tool.value);
  }

  private approverNamed(tool: string): UserId | null {
    if (this.requester) {
      return null;
    }

    const granted = this.approvals.find(
      ({ approval }) => approval.grants && approval.subject.name === tool,
    );

    return granted?.approval.decided?.by ?? null;
  }

  clearFor(input: {
    subject: ApprovalSubject;
    needed: ApprovalNeeded;
    body: ChatMessageBody;
    intent: ApprovalIntent | null;
    by: RunId;
    at: Date;
  }): ChatCleared {
    if (!this.hasCurrentRun(input.by)) {
      throw new InvalidChatTransitionError(
        `Run ${input.by.value} no longer works chat ${this.id.value}.`,
      );
    }

    const about = this.approvals.filter(({ approval }) =>
      approval.appliesTo(input.subject, null),
    );
    const granted = about.find(({ approval }) =>
      approval.grantedFor(input.needed.askedOf),
    );

    if (granted) {
      const goesFirst = this.approverNamed(input.subject.name);

      return goesFirst && !granted.approval.decided?.by.equals(goesFirst)
        ? { chat: this, check: { kind: 'another-first' } }
        : {
            chat: this.withApprovalAt(
              granted.position,
              granted.approval.claimed(),
            ),
            check: {
              kind: 'approved',
              claimed: granted.position,
              edited: granted.approval.goesAheadWith,
            },
          };
    }

    const dismissed = about.find(({ approval }) =>
      this.toldOf(approval, input.by),
    );

    if (dismissed) {
      return {
        chat: this,
        check: {
          kind: 'dismissed',
          reason: dismissed.approval.decided?.reason ?? '',
        },
      };
    }

    if (about.some(({ approval }) => approval.open)) {
      return { chat: this, check: { kind: 'pending' } };
    }

    const position = this.nextPosition;
    const asking = this.with({
      messages: [
        ...this.messages,
        ChatMessage.asksApproval({
          position,
          runId: input.by,
          body: input.body,
          approval: Approval.request(
            input.subject,
            null,
            input.needed,
            input.intent,
          ),
          at: input.at,
        }),
      ],
    });

    asking.record(
      new ChatApprovalAsked(this.id, this.workspaceId, this.reader, position),
    );

    return { chat: asking, check: { kind: 'pending' } };
  }

  // The run does not ask again for what a person just turned down. A later one can: things change.
  private toldOf(approval: Approval, runId: RunId): boolean {
    return (
      approval.dismisses &&
      this.messages.some(
        (message) =>
          message.kind === 'decided' &&
          message.at.getTime() === approval.decided?.at.getTime() &&
          message.wasAcknowledgedBy(runId),
      )
    );
  }

  private get approvals(): readonly {
    readonly position: MessagePosition;
    readonly approval: Approval;
  }[] {
    return this.messages.flatMap(({ position, approval }) =>
      approval ? [{ position, approval }] : [],
    );
  }

  approvalAt(position: MessagePosition): Approval {
    const found = this.approvals.find((each) => each.position.equals(position));

    if (!found) {
      throw new UnknownChatApprovalError(this.id.value, position.value);
    }

    return found.approval;
  }

  // The decision starts a run, which makes the call.
  decideApproval(input: {
    position: MessagePosition;
    decision: ApprovalDecision;
    by: UserId;
    reason: string;
    edits: ApprovalEdits | null;
    told: ChatMessageBody;
    at: Date;
  }): Chat {
    this.assertTakesPart(input.by);

    const settled = this.withApprovalAt(
      input.position,
      this.approvalAt(input.position).decide(
        input.decision,
        { by: input.by, at: input.at, reason: input.reason },
        input.edits,
      ),
    );
    const told = settled
      .with({
        messages: [
          ...settled.messages,
          ChatMessage.decided({
            position: settled.nextPosition,
            body: input.told,
            at: input.at,
          }),
        ],
      })
      .notResolvedFrom(input.at);

    told.record(
      new ChatApprovalDecided(
        this.id,
        this.workspaceId,
        this.reader,
        input.position,
      ),
    );

    return told;
  }

  // The call did not take effect, so it can be made again.
  returnApproval(position: MessagePosition): Chat {
    const approval = this.approvalAt(position);
    const returned = approval.returned();

    return returned.equals(approval)
      ? this
      : this.withApprovalAt(position, returned);
  }

  private withApprovalAt(position: MessagePosition, approval: Approval): Chat {
    return this.with({
      messages: this.messages.map((message) =>
        message.position.equals(position)
          ? message.withApproval(approval)
          : message,
      ),
    });
  }

  connectionAskRefusal(providedBy: string): ChatRefusal {
    return { kind: 'not-connected', providedBy };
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
    timeZone?: string | null;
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
    fromOutside: boolean;
    at: Date;
  }): Chat {
    const noted = this.with({
      messages: [
        ...this.messages,
        ChatMessage.happened({
          ...input,
          position: this.nextPosition,
          readAt: input.wakes ? null : this.nothingReadAfter(input.at),
        }),
      ],
    });
    const told = input.wakes ? noted.notResolvedFrom(input.at) : noted;

    told.record(
      new ChatHeardFromTask(this.id, this.workspaceId, this.reader, input.task),
    );

    return told;
  }

  // An event can come late. What it tells still counts as read after all that was read before.
  private nothingReadAfter(at: Date): Date {
    return this.messages.reduce(
      (latest, { acknowledgedAt }) =>
        acknowledgedAt && acknowledgedAt > latest ? acknowledgedAt : latest,
      at,
    );
  }

  // The next run reads it. It starts none.
  noted(body: ChatMessageBody, at: Date): Chat {
    const told = this.with({
      messages: [
        ...this.messages,
        ChatMessage.noted({ position: this.nextPosition, body, at }),
      ],
    });

    told.record(new AgentWoken(this.id, this.workspaceId, this.reader));

    return told;
  }

  // The next run reads it. It starts none. The same look is told of once.
  skippedLook(look: SkippedLook, at: Date): Chat {
    if (this.messages.some(({ skippedLook }) => skippedLook?.equals(look))) {
      return this;
    }

    const told = this.with({
      messages: [
        ...this.messages,
        ChatMessage.lookSkipped({
          position: this.nextPosition,
          look,
          at,
        }),
      ],
    });

    told.record(new AgentWoken(this.id, this.workspaceId, this.reader));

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

  /** Its agent could not start for this, so its next run reads it. The same news waits only once. */
  missedNews(body: ChatMessageBody, at: Date): Chat {
    return this.messages.some(
      (message) =>
        message.kind === 'noted' &&
        message.unacknowledged &&
        message.body.equals(body),
    )
      ? this
      : this.noted(body, at).missWakeUp(at);
  }

  /** Its agent could not start for what comes in here. That can arrive after this. */
  missWakeUp(at: Date): Chat {
    if (!this.scope.hearsOfItsTasks || this.missedWakeUp) {
      return this;
    }

    const missed = this.with({ missedWakeUp: true });
    missed.record(new ChatWakeUpMissed(this.id, this.workspaceId, at));

    return missed;
  }

  woken(wakeUp: ChatWakeUp, at: Date): Chat {
    if (this.messages.some((message) => message.wakeUp?.equals(wakeUp))) {
      return this;
    }

    if (wakeUp.onlyAnswers && !this.scope.question) {
      throw new InconsistentStateError(
        'chat',
        'only answers a task, but is not for a question of one',
      );
    }

    const woken = this.with({
      messages: [
        ...this.messages,
        ChatMessage.wokenBy({ position: this.nextPosition, wakeUp, at }),
      ],
    }).notResolvedFrom(at);

    woken.record(new AgentWoken(this.id, this.workspaceId, this.reader));

    return woken;
  }

  // The agent does not wake up for it any more, so no run takes it. One that has its run ends with that run.
  wakeUpOver(reference: string, at: Date): Chat {
    const waits = (message: ChatMessage) =>
      message.wakeUp?.reference === reference && message.unacknowledged;

    return this.messages.some(waits)
      ? this.with({
          messages: this.messages.map((message) =>
            waits(message) ? message.leftBehind(at) : message,
          ),
        })
      : this;
  }

  // The run did something here, such as asking for an approval, or took up what a person wrote.
  wasTouchedBy(runId: RunId): boolean {
    return this.messages.some(
      (message) =>
        (message.author !== null && message.wasAcknowledgedBy(runId)) ||
        (message.kind !== 'failed' && (message.runId?.equals(runId) ?? false)),
    );
  }

  // The agent did not answer in time, and people answer instead. Its next run reads that, and starts nothing by itself.
  // Null where it need not know.
  tookTooLong(reference: string, told: ChatMessageBody | null, at: Date): Chat {
    const ends = this.messages.some(
      ({ wakeUp }) => wakeUp?.reference === reference && !wakeUp.tookTooLong,
    );

    if (!ends) {
      return this;
    }

    const over = this.with({
      messages: this.messages.map((message) =>
        message.wakeUp?.reference === reference
          ? message.tookTooLong()
          : message,
      ),
    }).wakeUpOver(reference, at);

    return told ? over.noted(told, at) : over;
  }

  // Asked before this run leaves. What it was for is over: it took too long, or its wake-up was gone before it began and it
  // was withdrawn. Nobody sends again what came meanwhile, so that gets the next run. What another run took starts none
  // again: a person decides about that. What this one took in its last seconds has no answer yet.
  followsUpOnceOver(runId: RunId, isWithdrawn = false): boolean {
    return (
      this.hasCurrentRun(runId) &&
      (this.waitsForRun ||
        this.messages.some(
          (message) =>
            message.kind === 'message' && message.wasAcknowledgedBy(runId),
        )) &&
      this.messages.some(
        (message) =>
          message.wakeUp !== null &&
          (isWithdrawn || message.wakeUp.tookTooLong) &&
          message.wasAcknowledgedBy(runId),
      )
    );
  }

  // The agent found nothing worth saying. It may not hide that it did something or was asked something.
  staysQuiet(runId: RunId, checked: string): Chat {
    const wakeUp = this.hasCurrentRun(runId) ? this.currentWakeUp : null;

    if (!wakeUp) {
      throw new InvalidChatTransitionError(
        'Only a run that started by itself can stay quiet. Answer the person instead.',
      );
    }

    if (this.wasTouchedBy(runId)) {
      throw new InvalidChatTransitionError(
        'Something happened in this run, so do not stay quiet. Say in one or two sentences what you did.',
      );
    }

    return this.with({
      messages: this.messages.map((message) =>
        message.wakeUp?.equals(wakeUp) ? message.staysQuiet(checked) : message,
      ),
    });
  }

  // The run that nobody waits for was cancelled in the queue. Its wake-up waits again, behind the person who wrote. One
  // that took too long is over.
  yields(runId: RunId): Chat {
    if (!this.hasCurrentRun(runId) || this.purpose === 'answering') {
      return this;
    }

    const yielded = this.with({
      currentRunId: null,
      messages: this.messages.map((message) =>
        message.wasAcknowledgedBy(runId) && !message.wakeUp?.tookTooLong
          ? message.unacknowledge()
          : message,
      ),
    });

    yielded.record(
      new ChatRunEnded(this.id, this.workspaceId, this.reader, runId, false),
    );

    return yielded;
  }

  // Why its session must be renewed before it goes on. A person's own chat with no named agent is never renewed.
  renewalDue(next: HarnessId, now: Date): RenewalReason | null {
    return this.scope.agent === null || this.running || this.session === null
      ? null
      : SessionRenewal.reasonFor({
          size: this.sessionSize,
          lastRunEndedAt: this.lastRunEndedAt,
          harness: this.harness,
          next,
          now,
        });
  }

  // Its session writes down what the next one must know. What people write meanwhile waits.
  summarize(runId: RunId, reason: RenewalReason): Chat {
    if (this.running || this.session === null) {
      throw new InvalidChatTransitionError(
        `Chat ${this.id.value} has no session to summarize now.`,
      );
    }

    const summarizing = this.with({
      currentRunId: runId,
      purpose: 'summarizing',
      renewingFor: reason,
    });

    summarizing.record(
      new ChatRunAssigned(this.id, this.workspaceId, this.reader, runId, []),
    );

    return summarizing;
  }

  // Goes on in a new session that starts from the summary. Without one, the new session reads the messages again.
  renewed(input: {
    runId: RunId;
    summary: string | null;
    harness: HarnessId;
    notebookRevision: number | null;
    at: Date;
  }): Chat {
    if (
      !this.hasCurrentRun(input.runId) ||
      this.purpose !== 'summarizing' ||
      this.renewingFor === null
    ) {
      return this;
    }

    const next = this.with({
      currentRunId: null,
      session: null,
      claimedBy: null,
      sessionSize: null,
      lastRunEndedAt: input.at,
      messages: nonEmpty(input.summary)
        ? [
            ...this.messages,
            ChatMessage.renewed({
              position: this.nextPosition,
              runId: input.runId,
              renewal: ChatRenewal.of({
                reason: this.renewingFor,
                summary: input.summary,
                harness: input.harness,
                kept: SessionRenewal.kept(this.messages),
                notebookRevision: input.notebookRevision,
              }),
              at: input.at,
            }),
          ]
        : this.messages,
    });

    next.record(
      new ChatRunEnded(
        this.id,
        this.workspaceId,
        this.reader,
        input.runId,
        true,
      ),
    );

    return next;
  }

  // Where the person who wrote last was. Null when nobody said.
  get timeZone(): string | null {
    return (
      [...this.messages].reverse().find((message) => message.timeZone !== null)
        ?.timeZone ?? null
    );
  }

  get lastRenewal(): ChatRenewal | null {
    return this.lastRenewed?.renewal ?? null;
  }

  private get lastRenewed(): ChatMessage | null {
    return (
      [...this.messages].reverse().find((message) => message.renewal) ?? null
    );
  }

  // What a new session reads word for word.
  get carriedMessages(): readonly ChatMessage[] {
    const renewed = this.lastRenewed;

    if (!renewed) {
      return this.scope.agent
        ? SessionRenewal.reread(this.messages)
        : this.messages;
    }

    return this.messages.filter(
      (message) =>
        message.unacknowledged ||
        !message.position.isAtOrBefore(renewed.position) ||
        (renewed.renewal?.keeps(message.position) ?? false),
    );
  }

  // A run that wrote the summary says nothing of the session that follows it.
  recordSessionSize(runId: RunId, size: SessionSize): Chat {
    const replaced = this.messages.some(
      (message) => message.renewal && message.runId?.equals(runId),
    );

    return this.session === null || replaced || this.sessionSize?.equals(size)
      ? this
      : this.with({ sessionSize: size });
  }

  // An agent's chat takes what the agent has now. Another harness cannot continue the session.
  assignRun(runId: RunId, at: Date, setup: ChatSetup | null = null): Chat {
    if (this.running) {
      throw new InvalidChatTransitionError(
        `Chat ${this.id.value} already has a run in progress.`,
      );
    }

    // People go first. A wake-up waits for its own run, and so does what a task tells from outside.
    const alone = this.unacknowledged.find(
      (message) => message.startsRunOfItsOwn,
    );
    const purpose =
      alone &&
      !this.unacknowledged.some(
        (message) => message.waitsForRun && !message.startsRunOfItsOwn,
      )
        ? 'waking'
        : 'answering';
    const taken = this.unacknowledged.filter(
      (message) =>
        message.takenBy(purpose) &&
        (!message.startsRunOfItsOwn ||
          message === alone ||
          (alone?.tellsFromOutside === true && message.tellsFromOutside)),
    );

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
      ...(!continues && {
        session: null,
        claimedBy: null,
        sessionSize: null,
      }),
      currentRunId: runId,
      purpose,
      missedWakeUp: false,
      messages: this.messages.map((message) =>
        taken.includes(message) ? message.acknowledge(runId, at) : message,
      ),
    });

    assigned.record(
      new ChatRunAssigned(
        this.id,
        this.workspaceId,
        this.reader,
        runId,
        taken.map((message) => message.position),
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

  // Whether the chat says so. A run that failed can have kept its session.
  hasFailed(runId: RunId): boolean {
    return this.messages.some(
      (message) =>
        message.kind === 'failed' && (message.runId?.equals(runId) ?? false),
    );
  }

  // Whether the limit that a question's thread took from the main chat kept this run from answering. What a person writes
  // meanwhile waits for a run of its own.
  keptFromAnswering(runId: RunId): boolean {
    const wakeUp = this.wakeUpOf(runId);

    return (
      this.scope.standsInForMain &&
      wakeUp?.fromOutside === true &&
      !wakeUp.onlyAnswers
    );
  }

  runEndedWithoutSession(runId: RunId, stopped = false): Chat {
    if (!this.hasCurrentRun(runId)) {
      return this;
    }

    const released = this.releasedFrom(runId);
    // A lost run can leave text from outside in its session, where a run that is not limited would read it.
    const ended = this.messages.some(
      (message) => message.tellsFromOutside && message.wasAcknowledgedBy(runId),
    )
      ? released.with({ session: null, claimedBy: null, sessionSize: null })
      : released;

    ended.record(
      new ChatRunEnded(
        this.id,
        this.workspaceId,
        this.reader,
        runId,
        false,
        stopped,
      ),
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
        // A wake-up is not tried again. The agent hears that it failed.
        message.wasAcknowledgedBy(runId) && !message.wakeUp
          ? message.unacknowledge()
          : message,
      ),
    });
  }

  runEnded(runId: RunId, ending: ChatRunEnding): ChatAfterRun {
    if (!this.hasCurrentRun(runId)) {
      return { chat: this, followsUp: false };
    }

    if (!ending.session) {
      return {
        chat: this.runEndedWithoutSession(runId, ending.stopped),
        followsUp: this.followsUpOnceOver(runId),
      };
    }

    const recorded = this.quietWithoutWords(ending.lastWordsAt)
      .endRun(runId)
      .recordSession(ending.session, ending.claimedBy)
      .with({
        lastWordsAt: ending.lastWordsAt ?? this.lastWordsAt,
        lastRunEndedAt: ending.endedAt,
      })
      .resolutionAfter(runId, ending);

    recorded.record(
      new ChatRunEnded(
        this.id,
        this.workspaceId,
        this.reader,
        runId,
        true,
        ending.stopped,
      ),
    );

    return { chat: recorded, followsUp: recorded.wantsFollowUp };
  }

  // A wake-up that ends without a word had nothing to say, also when the agent did not say so.
  private quietWithoutWords(lastWordsAt: Date | null): Chat {
    const wakeUp = this.currentWakeUp;

    return wakeUp &&
      !wakeUp.isQuiet &&
      !wakeUp.tookTooLong &&
      lastWordsAt === null
      ? this.with({
          messages: this.messages.map((message) =>
            message.wakeUp?.equals(wakeUp) ? message.staysQuiet('') : message,
          ),
        })
      : this;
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

    return this.resolvedAt ? this.openedAgain(ending.endedAt) : this;
  }

  private resolvedSince(lastWordsAt: Date | null): boolean {
    return (
      this.resolvedAt !== null &&
      (lastWordsAt === null || this.resolvedAt >= lastWordsAt)
    );
  }

  private get nothingWaits(): boolean {
    return (
      this.openProposals.length === 0 &&
      !this.approvals.some(({ approval }) => approval.open) &&
      !this.waitsForRun
    );
  }

  // Nobody goes on in the thread of a question after its run, or when none began, so its working copy need not wait for
  // anybody. News of the tasks proposed there, and what they ask, goes elsewhere. Not while something in it is open, nor
  // once a person wrote there or reopened it: then people decide.
  resolvedOnceItsQuestionIsOver(at: Date): Chat {
    return this.scope.standsInForMain &&
      this.resolvedAt === null &&
      this.reopenedAt === null &&
      !this.running &&
      this.nothingWaits &&
      !this.aPersonWrote &&
      !this.messages.some(({ kind }) => kind === 'opened')
      ? this.resolvedAs(at)
      : this;
  }

  private get aPersonWrote(): boolean {
    return this.messages.some(({ kind }) => kind === WRITTEN_BY_A_PERSON);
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

    const joining = this.joiningRun;
    const messages = this.messages.map((message) =>
      message.position.isAtOrBefore(position) && joining.includes(message)
        ? message.acknowledge(runId, at)
        : message,
    );

    if (messages.every((message, index) => message === this.messages[index])) {
      return this;
    }

    const acknowledged = this.with({
      messages,
      missedWakeUp:
        this.missedWakeUp &&
        (!this.holdsNews || messages.some((message) => message.isNewsToAgent)),
    });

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
      fromOutside:
        this.isLedFromOutside ||
        ProposalList.named(this.proposals, input.replaces ?? []).some((each) =>
          this.isProposalFromOutside(each),
        ),
    });
    const proposed = replaced.chat
      .with({ messages: [...replaced.chat.messages, message] })
      .notResolvedFrom(input.at);

    proposed.assertLooksBackWithinBounds(input.runId);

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

  // A run that nobody asked for must not flood the team, however fast people decide. One that takes the place of another counts once.
  private assertLooksBackWithinBounds(runId: RunId): void {
    const atMost = this.onlyLooksBack
      ? (this.currentWakeUp?.proposalsAtMost ?? 0)
      : Number.POSITIVE_INFINITY;
    const proposed = this.messages.filter(
      ({ proposal, runId: by }) =>
        proposal !== null &&
        proposal.state !== 'replaced' &&
        by?.equals(runId) === true,
    ).length;

    if (proposed > atMost) {
      throw new InvalidTaskProposalError(
        `This run looks back at completed tasks, so it proposes at most ${atMost} tasks. Replace a weaker proposal with --replaces, or stop here.`,
      );
    }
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

  // The agent that can look after the task of a proposal. When text from outside led to it, the agent may only answer there:
  // whoever accepts it approves the task, not that such text reaches the agent with all its tools. It answers in a thread
  // that the team reads, so the proposer does not look after such a task that was planned in private.
  proposerAt(position: MessagePosition): Proposer | null {
    const { agent, isShared } = this.scope;
    const fromOutside = this.isLedToFromOutside(position);

    return agent && (isShared || !fromOutside) ? { agent, fromOutside } : null;
  }

  isLedToFromOutside(position: MessagePosition): boolean {
    return this.isProposalFromOutside(this.proposalAt(position));
  }

  // Where the proposal does not say so, any text from outside before it counts.
  private isProposalFromOutside(proposal: TaskProposal): boolean {
    return (
      proposal.fromOutside ??
      this.messages.some(
        (each) =>
          each.position.value < proposal.position.value &&
          (each.tellsFromOutside || each.wakeUp?.fromOutside === true),
      )
    );
  }

  accept(position: MessagePosition, by: UserId, at: Date): Chat {
    this.assertTakesPart(by);

    return this.accepted(position, by, null, at);
  }

  // The agent starts what it proposed in its current run, without waiting for a person.
  startedByAgent(position: MessagePosition, start: AgentStart, at: Date): Chat {
    if (
      !this.running ||
      !this.scope.agent?.equals(start.agent.id) ||
      this.limit !== null ||
      // What a goal covers needs nobody to ask for it.
      (start.goal === null && start.onItsOwn !== this.actsOnItsOwn)
    ) {
      throw new InvalidChatTransitionError(
        `The agent of chat ${this.id.value} cannot start this task.`,
      );
    }

    return this.accepted(position, null, start, at);
  }

  private accepted(
    position: MessagePosition,
    by: UserId | null,
    start: AgentStart | null,
    at: Date,
  ): Chat {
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
        start,
        this.reader,
      ),
    );

    return next;
  }

  proposalBecame(position: MessagePosition, taskId: TaskId, at: Date): Chat {
    const became = this.replaceProposal(
      this.proposalAt(position).createdAs(taskId, at),
    );
    const resolved = became
      .resolvedOnceAnswered(at)
      .resolvedOnceItsQuestionIsOver(at);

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
    const reopened = proposal.resolvedAt ? proposal.openedAgain(at) : proposal;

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

  dismiss(
    position: MessagePosition,
    by: UserId,
    at: Date,
    because: DismissalReason | null = null,
  ): Chat {
    this.assertTakesPart(by);

    const next = this.replaceProposal(
      this.proposalAt(position).dismiss(at, because),
    )
      .resolvedOnceAnswered(at)
      .resolvedOnceItsQuestionIsOver(at);

    next.record(
      new ProposalDismissed(this.id, this.workspaceId, this.reader, position),
    );

    return next;
  }

  restoreProposal(position: MessagePosition, by: UserId, at: Date): Chat {
    this.assertTakesPart(by);

    const proposal = this.replaceProposal(this.proposalAt(position).restore());
    const restored = proposal.resolvedAt ? proposal.openedAgain(at) : proposal;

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
    // An agent keeps its files as long as its main chat, also while its session is renewed.
    return this.session || this.scope.isMain
      ? WorkingCopyRelease.held()
      : WorkingCopyRelease.since(this.lastRunEndedAt ?? this.createdAt);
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
    purpose?: ChatRunPurpose;
    renewingFor?: RenewalReason | null;
    sessionSize?: SessionSize | null;
    lastRunEndedAt?: Date | null;
    missedWakeUp?: boolean;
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
    const runId =
      part.currentRunId !== undefined ? part.currentRunId : this.currentRunId;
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
      runId,
      part.session !== undefined ? part.session : this.session,
      part.claimedBy !== undefined ? part.claimedBy : this.claimedBy,
      this.createdAt,
      part.resolvedAt !== undefined ? part.resolvedAt : this.resolvedAt,
      part.readAt !== undefined ? part.readAt : this.readAt,
      part.reopenedAt !== undefined ? part.reopenedAt : this.reopenedAt,
      part.lastWordsAt !== undefined ? part.lastWordsAt : this.lastWordsAt,
      runId ? (part.purpose ?? this.purpose ?? 'answering') : null,
      runId ? (part.renewingFor ?? this.renewingFor) : null,
      part.sessionSize !== undefined ? part.sessionSize : this.sessionSize,
      part.lastRunEndedAt !== undefined
        ? part.lastRunEndedAt
        : this.lastRunEndedAt,
      part.missedWakeUp ?? this.missedWakeUp,
      this.version,
    );

    next.inheritEvents(this);

    return next;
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
