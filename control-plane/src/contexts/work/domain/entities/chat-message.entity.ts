import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { TaskProposal } from '@work/domain/entities/task-proposal.entity';
import type { Approval } from '@work/domain/value-objects/approval.vo';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import type { ChatPullRequest } from '@work/domain/value-objects/chat-pull-request.vo';
import type { ChatRenewal } from '@work/domain/value-objects/chat-renewal.vo';
import type { ChatRunPurpose } from '@work/domain/value-objects/chat-run-purpose';
import type { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';
import type { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import type { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { ProposalPosition } from '@work/domain/value-objects/proposal-position.vo';
import type { SkippedLook } from '@work/domain/value-objects/skipped-look.vo';
import type { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import type { TaskEnding } from '@work/domain/value-objects/task-ending.vo';
import type { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TraceReference } from '@work/domain/value-objects/trace-reference.vo';

export const CHAT_MESSAGE_KINDS = [
  'message',
  'proposed',
  'opened',
  'happened',
  'failed',
  'task-ended',
  'greeting',
  // What the agent must know, and what starts no run.
  'noted',
  'wake-up',
  'renewed',
  // The agent did not look what a completed task left behind.
  'look-skipped',
  // The agent asks before it calls a tool, and what a person said to it.
  'approval',
  'decided',
] as const;

export type ChatMessageKind = (typeof CHAT_MESSAGE_KINDS)[number];

/** What a person wrote in the chat. What somebody decided there is not that, also with a reason. */
export const WRITTEN_BY_A_PERSON = 'message' satisfies ChatMessageKind;

export class ChatMessage {
  private constructor(
    readonly position: MessagePosition,
    readonly kind: ChatMessageKind,
    readonly body: ChatMessageBody,
    readonly at: Date,
    readonly author: UserId | null,
    readonly runId: RunId | null,
    readonly attachments: readonly Attachment[],
    readonly traces: readonly TraceReference[],
    readonly proposal: TaskProposal | null,
    readonly acknowledgedAt: Date | null,
    readonly acknowledgedBy: RunId | null,
    readonly pullRequest: ChatPullRequest | null,
    readonly taskEnding: TaskEnding | null = null,
    readonly wakeUp: ChatWakeUp | null = null,
    readonly renewal: ChatRenewal | null = null,
    // Where its author was, as in Europe/Luxembourg.
    readonly timeZone: string | null = null,
    readonly approval: Approval | null = null,
    // What happened to a task, in words that anybody can have written.
    private readonly toldFromOutside: boolean = false,
    readonly skippedLook: SkippedLook | null = null,
  ) {}

  static sent(input: {
    position: MessagePosition;
    by: UserId;
    body: ChatMessageBody;
    attachments?: readonly Attachment[];
    traces?: readonly TraceReference[];
    timeZone?: string | null;
    at: Date;
  }): ChatMessage {
    return new ChatMessage(
      input.position,
      'message',
      input.body,
      input.at,
      input.by,
      null,
      input.attachments ?? [],
      TraceReference.distinct(input.traces ?? []),
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      input.timeZone ?? null,
    );
  }

  static propose(input: {
    position: MessagePosition;
    runId: RunId;
    placement: ProposalPlacement;
    title: TaskTitle;
    description: TaskDescription | null;
    base: Branch | null;
    blockedBy?: readonly ProposalPosition[];
    blockedByTasks?: readonly TaskId[];
    fromOutside: boolean;
    attachments?: readonly Attachment[];
    at: Date;
  }): ChatMessage {
    return new ChatMessage(
      input.position,
      'proposed',
      ChatMessageBody.of(input.title.value),
      input.at,
      null,
      input.runId,
      input.attachments ?? [],
      [],
      TaskProposal.open({
        ...input,
        position: ProposalPosition.of(input.position.value),
      }),
      input.at,
      null,
      null,
    );
  }

  static opened(input: {
    position: MessagePosition;
    runId: RunId;
    title: string;
    pullRequest: ChatPullRequest;
    at: Date;
  }): ChatMessage {
    return new ChatMessage(
      input.position,
      'opened',
      ChatMessageBody.of(input.title),
      input.at,
      null,
      input.runId,
      [],
      [],
      null,
      input.at,
      null,
      input.pullRequest,
    );
  }

  static happened(input: {
    position: MessagePosition;
    body: ChatMessageBody;
    // Null when a run must take it up.
    readAt: Date | null;
    fromOutside: boolean;
    at: Date;
  }): ChatMessage {
    return new ChatMessage(
      input.position,
      'happened',
      input.body,
      input.at,
      null,
      null,
      [],
      [],
      null,
      input.readAt,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      input.fromOutside,
    );
  }

  static noted(input: {
    position: MessagePosition;
    body: ChatMessageBody;
    at: Date;
  }): ChatMessage {
    return new ChatMessage(
      input.position,
      'noted',
      input.body,
      input.at,
      null,
      null,
      [],
      [],
      null,
      null,
      null,
      null,
    );
  }

  static failed(input: {
    position: MessagePosition;
    runId: RunId;
    reason: ChatMessageBody;
    at: Date;
  }): ChatMessage {
    return new ChatMessage(
      input.position,
      'failed',
      input.reason,
      input.at,
      null,
      input.runId,
      [],
      [],
      null,
      input.at,
      null,
      null,
    );
  }

  static taskEnded(input: {
    position: MessagePosition;
    ending: TaskEnding;
    at: Date;
  }): ChatMessage {
    return new ChatMessage(
      input.position,
      'task-ended',
      ChatMessageBody.of(input.ending.title.value),
      input.at,
      null,
      null,
      [],
      [],
      null,
      null,
      null,
      null,
      input.ending,
    );
  }

  // Nobody wrote yet. It makes the agent say hello.
  static greeting(input: { position: MessagePosition; at: Date }): ChatMessage {
    return new ChatMessage(
      input.position,
      'greeting',
      ChatMessageBody.of('Joined the team'),
      input.at,
      null,
      null,
      [],
      [],
      null,
      null,
      null,
      null,
    );
  }

  static wokenBy(input: {
    position: MessagePosition;
    wakeUp: ChatWakeUp;
    at: Date;
  }): ChatMessage {
    return new ChatMessage(
      input.position,
      'wake-up',
      ChatMessageBody.cut(input.wakeUp.subject),
      input.at,
      null,
      null,
      [],
      [],
      null,
      null,
      null,
      null,
      null,
      input.wakeUp,
    );
  }

  // Where the chat went on in a new session. The run that wrote the summary made it.
  static renewed(input: {
    position: MessagePosition;
    runId: RunId;
    renewal: ChatRenewal;
    at: Date;
  }): ChatMessage {
    return new ChatMessage(
      input.position,
      'renewed',
      ChatMessageBody.of('Summarized the conversation so far'),
      input.at,
      null,
      input.runId,
      [],
      [],
      null,
      input.at,
      null,
      null,
      null,
      null,
      input.renewal,
    );
  }

  static lookSkipped(input: {
    position: MessagePosition;
    look: SkippedLook;
    at: Date;
  }): ChatMessage {
    return new ChatMessage(
      input.position,
      'look-skipped',
      ChatMessageBody.cut(input.look.subject),
      input.at,
      null,
      null,
      [],
      [],
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      false,
      input.look,
    );
  }

  static asksApproval(input: {
    position: MessagePosition;
    runId: RunId;
    body: ChatMessageBody;
    approval: Approval;
    at: Date;
  }): ChatMessage {
    return new ChatMessage(
      input.position,
      'approval',
      input.body,
      input.at,
      null,
      input.runId,
      [],
      [],
      null,
      input.at,
      null,
      null,
      null,
      null,
      null,
      null,
      input.approval,
    );
  }

  // It starts a run, for nobody: the approval lends the access of a person to one call only.
  static decided(input: {
    position: MessagePosition;
    body: ChatMessageBody;
    at: Date;
  }): ChatMessage {
    return new ChatMessage(
      input.position,
      'decided',
      input.body,
      input.at,
      null,
      null,
      [],
      [],
      null,
      null,
      null,
      null,
    );
  }

  static rehydrate(input: {
    position: MessagePosition;
    kind: ChatMessageKind;
    body: ChatMessageBody;
    at: Date;
    author: UserId | null;
    runId: RunId | null;
    attachments: readonly Attachment[];
    traces: readonly TraceReference[];
    proposal: TaskProposal | null;
    acknowledgedAt: Date | null;
    acknowledgedBy: RunId | null;
    pullRequest: ChatPullRequest | null;
    taskEnding?: TaskEnding | null;
    wakeUp?: ChatWakeUp | null;
    renewal?: ChatRenewal | null;
    timeZone?: string | null;
    approval?: Approval | null;
    fromOutside?: boolean;
    skippedLook?: SkippedLook | null;
  }): ChatMessage {
    if (input.body.notice !== null && input.kind !== 'message') {
      throw new InconsistentStateError(
        'chat message',
        `is a ${input.kind} message with a notice`,
      );
    }

    if (input.fromOutside === true && input.kind !== 'happened') {
      throw new InconsistentStateError(
        'chat message',
        `is a ${input.kind} message that a task told from outside`,
      );
    }

    if ((input.kind === 'approval') !== Boolean(input.approval)) {
      throw new InconsistentStateError(
        'chat message',
        `is a ${input.kind} message ${input.approval ? 'with' : 'without'} an approval`,
      );
    }

    if ((input.kind === 'wake-up') !== Boolean(input.wakeUp)) {
      throw new InconsistentStateError(
        'chat message',
        `is a ${input.kind} message ${input.wakeUp ? 'with' : 'without'} a wake-up`,
      );
    }

    if ((input.kind === 'renewed') !== Boolean(input.renewal)) {
      throw new InconsistentStateError(
        'chat message',
        `is a ${input.kind} message ${input.renewal ? 'with' : 'without'} a renewal`,
      );
    }

    if ((input.kind === 'look-skipped') !== Boolean(input.skippedLook)) {
      throw new InconsistentStateError(
        'chat message',
        `is a ${input.kind} message ${input.skippedLook ? 'with' : 'without'} a skipped look`,
      );
    }

    if (
      input.proposal &&
      input.proposal.position.value !== input.position.value
    ) {
      throw new InconsistentStateError(
        'chat message',
        'has a proposal made somewhere else',
      );
    }

    if ((input.kind === 'proposed') !== (input.proposal !== null)) {
      throw new InconsistentStateError(
        'chat message',
        `is a ${input.kind} message ${input.proposal ? 'with' : 'without'} a proposal`,
      );
    }

    if (
      input.kind === 'proposed' &&
      (input.runId === null || input.author !== null)
    ) {
      throw new InconsistentStateError(
        'chat message',
        'is a proposal not made by a run',
      );
    }

    if (
      input.kind === 'message' &&
      (input.author === null || input.runId !== null)
    ) {
      throw new InconsistentStateError(
        'chat message',
        'is a message not sent by a person',
      );
    }

    if ((input.kind === 'opened') !== (input.pullRequest !== null)) {
      throw new InconsistentStateError(
        'chat message',
        `is a ${input.kind} message ${input.pullRequest ? 'with' : 'without'} a pull request`,
      );
    }

    if (
      input.kind === 'opened' &&
      (input.runId === null || input.author !== null)
    ) {
      throw new InconsistentStateError(
        'chat message',
        'is a pull request not opened by a run',
      );
    }

    if (
      input.kind === 'happened' &&
      (input.runId !== null || input.author !== null)
    ) {
      throw new InconsistentStateError(
        'chat message',
        'is an event with a person or a run as its author',
      );
    }

    if ((input.kind === 'task-ended') !== Boolean(input.taskEnding)) {
      throw new InconsistentStateError(
        'chat message',
        `is a ${input.kind} message ${input.taskEnding ? 'with' : 'without'} how a task ended`,
      );
    }

    if (
      input.kind === 'task-ended' &&
      (input.runId !== null || input.author !== null)
    ) {
      throw new InconsistentStateError(
        'chat message',
        'is the end of a task with a person or a run as its author',
      );
    }

    if (
      input.kind === 'greeting' &&
      (input.runId !== null || input.author !== null)
    ) {
      throw new InconsistentStateError(
        'chat message',
        'is a greeting with a person or a run as its author',
      );
    }

    if (
      input.kind === 'failed' &&
      (input.runId === null || input.author !== null)
    ) {
      throw new InconsistentStateError(
        'chat message',
        'is a failure not of a run',
      );
    }

    if (input.acknowledgedBy && !input.acknowledgedAt) {
      throw new InconsistentStateError(
        'chat message',
        'names the run that acknowledged it but not when',
      );
    }

    return new ChatMessage(
      input.position,
      input.kind,
      input.body,
      input.at,
      input.author,
      input.runId,
      input.attachments,
      input.traces,
      input.proposal,
      input.acknowledgedAt,
      input.acknowledgedBy,
      input.pullRequest,
      input.taskEnding ?? null,
      input.wakeUp ?? null,
      input.renewal ?? null,
      input.timeZone ?? null,
      input.approval ?? null,
      input.fromOutside ?? false,
      input.skippedLook ?? null,
    );
  }

  /** Whether its words are from outside and came with a task, not with a plan of the agent. */
  get tellsFromOutside(): boolean {
    return this.toldFromOutside;
  }

  // Whether anybody can have written what it tells, whatever brought it.
  get bringsTextFromOutside(): boolean {
    return this.toldFromOutside || this.wakeUp?.fromOutside === true;
  }

  get unacknowledged(): boolean {
    return (
      (this.kind === 'message' ||
        this.kind === 'happened' ||
        this.kind === 'task-ended' ||
        this.kind === 'noted' ||
        this.kind === 'look-skipped' ||
        this.kind === 'greeting' ||
        this.kind === 'decided' ||
        this.kind === 'wake-up') &&
      this.acknowledgedAt === null
    );
  }

  // What it is about, in the first words that say it. Null where it has none, as with a message that is only a file.
  get subject(): string | null {
    return (
      [
        this.proposal?.title.value,
        this.taskEnding?.title.value,
        this.body.value,
        this.wakeUp?.causes[0]?.subject,
      ].find((words) => nonEmpty(words?.trim())) ?? null
    );
  }

  // Whether it needs a run now. The end of a task is only read by the next run.
  get waitsForRun(): boolean {
    return (
      this.unacknowledged &&
      this.kind !== 'task-ended' &&
      this.kind !== 'noted' &&
      this.kind !== 'look-skipped'
    );
  }

  // Whether an agent that may start again is to read it. What it skipped stays skipped until a person asks, and so does the end
  // of a task that text from outside led to.
  get isNewsToAgent(): boolean {
    return (
      this.unacknowledged &&
      !this.waitsForRun &&
      this.kind !== 'look-skipped' &&
      !this.taskEnding?.fromOutside
    );
  }

  // A person does not need to be told what they said or did themself.
  isNewsTo(person: UserId | null): boolean {
    return (
      this.kind !== 'message' &&
      this.kind !== 'greeting' &&
      this.kind !== 'noted' &&
      this.kind !== 'wake-up' &&
      this.kind !== 'renewed' &&
      this.kind !== 'look-skipped' &&
      this.kind !== 'decided' &&
      !(person !== null && (this.taskEnding?.by?.equals(person) ?? false))
    );
  }

  proposedIn(runId: RunId): boolean {
    return this.proposal !== null && (this.runId?.equals(runId) ?? false);
  }

  wasAcknowledgedBy(runId: RunId): boolean {
    return this.acknowledgedBy?.equals(runId) ?? false;
  }

  acknowledge(runId: RunId, at: Date): ChatMessage {
    return this.unacknowledged
      ? this.with({ acknowledgedAt: at, acknowledgedBy: runId })
      : this;
  }

  unacknowledge(): ChatMessage {
    if (this.acknowledgedBy === null) {
      throw new InconsistentStateError(
        'chat message',
        'was never acknowledged by a run, so it cannot be unacknowledged',
      );
    }

    return this.with({ acknowledgedAt: null, acknowledgedBy: null });
  }

  // No run reads it any more.
  leftBehind(at: Date): ChatMessage {
    return this.unacknowledged ? this.with({ acknowledgedAt: at }) : this;
  }

  // Whether it starts a run that nobody waits for and that acts for nobody.
  get startsRunOfItsOwn(): boolean {
    return this.kind === 'wake-up' || this.tellsFromOutside;
  }

  // A wake-up has its one run, so another run never takes it over. Nor does one that acts for a person read text from outside.
  takenBy(purpose: ChatRunPurpose): boolean {
    switch (purpose) {
      case 'answering':
        return !this.startsRunOfItsOwn;
      case 'waking':
        return true;
      case 'summarizing':
        return false;
    }
  }

  tookTooLong(): ChatMessage {
    return this.wakeUp ? this.with({ wakeUp: this.wakeUp.endedLate() }) : this;
  }

  staysQuiet(checked: string): ChatMessage {
    if (!this.wakeUp) {
      throw new InconsistentStateError('chat message', 'is no wake-up');
    }

    return this.with({ wakeUp: this.wakeUp.staysQuiet(checked) });
  }

  withProposal(proposal: TaskProposal): ChatMessage {
    if (!this.proposal?.equals(proposal)) {
      throw new InconsistentStateError(
        'chat message',
        'cannot take a proposal it did not make',
      );
    }

    return this.with({ proposal });
  }

  withApproval(approval: Approval): ChatMessage {
    if (!this.approval?.subject.equals(approval.subject)) {
      throw new InconsistentStateError(
        'chat message',
        'cannot take an approval it did not ask for',
      );
    }

    return this.with({ approval });
  }

  equals(other: ChatMessage): boolean {
    return this.position.equals(other.position);
  }

  private with(part: {
    acknowledgedAt?: Date | null;
    acknowledgedBy?: RunId | null;
    proposal?: TaskProposal | null;
    wakeUp?: ChatWakeUp;
    approval?: Approval;
  }): ChatMessage {
    return new ChatMessage(
      this.position,
      this.kind,
      this.body,
      this.at,
      this.author,
      this.runId,
      this.attachments,
      this.traces,
      part.proposal !== undefined ? part.proposal : this.proposal,
      part.acknowledgedAt !== undefined
        ? part.acknowledgedAt
        : this.acknowledgedAt,
      part.acknowledgedBy !== undefined
        ? part.acknowledgedBy
        : this.acknowledgedBy,
      this.pullRequest,
      this.taskEnding,
      part.wakeUp ?? this.wakeUp,
      this.renewal,
      this.timeZone,
      part.approval ?? this.approval,
      this.toldFromOutside,
      this.skippedLook,
    );
  }
}
