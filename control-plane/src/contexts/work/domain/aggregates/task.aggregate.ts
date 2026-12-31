import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf, itemAt, lastOf } from '@shared-kernel/domain/item-at';
import type { AgentCommand } from '@shared-kernel/domain/value-objects/agent-command.vo';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Hold } from '@work/domain/entities/hold.entity';
import {
  TaskNote,
  type TaskNoteForm,
  type TaskNoteKind,
  canBeWrittenByAnybody,
} from '@work/domain/entities/task-note.entity';
import { LineResumed } from '@work/domain/events/line-resumed.event';
import { PullRequestOpened } from '@work/domain/events/pull-request-opened.event';
import { PullRequestReviewTaken } from '@work/domain/events/pull-request-review-taken.event';
import { TaskActedOn } from '@work/domain/events/task-acted-on.event';
import { TaskAgentAnswerCorrected } from '@work/domain/events/task-agent-answer-corrected.event';
import { TaskAgentSpoke } from '@work/domain/events/task-agent-spoke.event';
import { TaskAgentsTagged } from '@work/domain/events/task-agents-tagged.event';
import { TaskAnsweredByAgent } from '@work/domain/events/task-answered-by-agent.event';
import { TaskAnswered } from '@work/domain/events/task-answered.event';
import { TaskApprovalClaimed } from '@work/domain/events/task-approval-claimed.event';
import { TaskApprovalReturned } from '@work/domain/events/task-approval-returned.event';
import { TaskAskLeftToPeople } from '@work/domain/events/task-ask-left-to-people.event';
import { TaskAskedAgent } from '@work/domain/events/task-asked-agent.event';
import { TaskAsked } from '@work/domain/events/task-asked.event';
import { TaskAssigned } from '@work/domain/events/task-assigned.event';
import { TaskBaseMoved } from '@work/domain/events/task-base-moved.event';
import { TaskBlockersChanged } from '@work/domain/events/task-blockers-changed.event';
import { TaskCompleted } from '@work/domain/events/task-completed.event';
import { TaskConversationRead } from '@work/domain/events/task-conversation-read.event';
import { TaskConversationReopened } from '@work/domain/events/task-conversation-reopened.event';
import { TaskDeleted } from '@work/domain/events/task-deleted.event';
import { TaskDraftSent } from '@work/domain/events/task-draft-sent.event';
import { TaskEndingReported } from '@work/domain/events/task-ending-reported.event';
import { TaskFailed } from '@work/domain/events/task-failed.event';
import { TaskFinished } from '@work/domain/events/task-finished.event';
import { TaskHeld } from '@work/domain/events/task-held.event';
import { TaskMarkReleased } from '@work/domain/events/task-mark-released.event';
import { TaskMarked } from '@work/domain/events/task-marked.event';
import { TaskMoved } from '@work/domain/events/task-moved.event';
import { TaskNotedForChat } from '@work/domain/events/task-noted-for-chat.event';
import { TaskNoted } from '@work/domain/events/task-noted.event';
import { TaskNotesAcknowledged } from '@work/domain/events/task-notes-acknowledged.event';
import { TaskOpened } from '@work/domain/events/task-opened.event';
import { TaskPassed } from '@work/domain/events/task-passed.event';
import { TaskPullRequestClosed } from '@work/domain/events/task-pull-request-closed.event';
import { TaskPullRequestReopened } from '@work/domain/events/task-pull-request-reopened.event';
import { TaskQuestionOverForAgent } from '@work/domain/events/task-question-over-for-agent.event';
import { TaskQuestionTaken } from '@work/domain/events/task-question-taken.event';
import { TaskReopened } from '@work/domain/events/task-reopened.event';
import { TaskReordered } from '@work/domain/events/task-reordered.event';
import { TaskRunAssigned } from '@work/domain/events/task-run-assigned.event';
import { TaskRunDetached } from '@work/domain/events/task-run-detached.event';
import { TaskRunEnded } from '@work/domain/events/task-run-ended.event';
import { TaskRunNotStarted } from '@work/domain/events/task-run-not-started.event';
import { TaskRunStartDropped } from '@work/domain/events/task-run-start-dropped.event';
import { TaskSessionKept } from '@work/domain/events/task-session-kept.event';
import { TaskStartedOver } from '@work/domain/events/task-started-over.event';
import { TaskToldAgent } from '@work/domain/events/task-told-agent.event';
import { TaskTurnAwaited } from '@work/domain/events/task-turn-awaited.event';
import { TaskViewWanted } from '@work/domain/events/task-view-wanted.event';
import { AssignedToAnotherPersonError } from '@work/domain/exceptions/assigned-to-another-person.error';
import { AssigneeWithoutAccessError } from '@work/domain/exceptions/assignee-without-access.error';
import { ConversationMovedOnError } from '@work/domain/exceptions/conversation-moved-on.error';
import { DraftAlreadySentError } from '@work/domain/exceptions/draft-already-sent.error';
import { HeldForAgentChatError } from '@work/domain/exceptions/held-for-agent-chat.error';
import { InvalidApprovalAnswerError } from '@work/domain/exceptions/invalid-approval-answer.error';
import { InvalidAttachmentError } from '@work/domain/exceptions/invalid-attachment.error';
import { InvalidTaskBlockerError } from '@work/domain/exceptions/invalid-task-blocker.error';
import { InvalidTaskTransitionError } from '@work/domain/exceptions/invalid-task-transition.error';
import { MoveDeniedError } from '@work/domain/exceptions/move-denied.error';
import { NoRepositoryError } from '@work/domain/exceptions/no-repository.error';
import { NotATeamMemberError } from '@work/domain/exceptions/not-a-team-member.error';
import {
  NotOnTheTeamAskedError,
  type TeamAction,
} from '@work/domain/exceptions/not-on-the-team-asked.error';
import { NothingSaidError } from '@work/domain/exceptions/nothing-said.error';
import { ReopenedByNobodyError } from '@work/domain/exceptions/reopened-by-nobody.error';
import { RunAwaitsDecisionError } from '@work/domain/exceptions/run-awaits-decision.error';
import { StaleTaskRevisionError } from '@work/domain/exceptions/stale-task-revision.error';
import { TaskBlockedError } from '@work/domain/exceptions/task-blocked.error';
import { TaskChangedMeanwhileError } from '@work/domain/exceptions/task-changed-meanwhile.error';
import { TaskNotReopenableError } from '@work/domain/exceptions/task-not-reopenable.error';
import { TaskOnHoldError } from '@work/domain/exceptions/task-on-hold.error';
import { UnknownStationError } from '@work/domain/exceptions/unknown-station.error';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import { UnreviewablePullRequestError } from '@work/domain/exceptions/unreviewable-pull-request.error';
import {
  AgentsAnswers,
  type AnswerDenied,
  deniedWords,
  toldPeople,
  type Withheld,
} from '@work/domain/services/agents-answers';
import {
  type Conversant,
  ConversationAudience,
  type ConversationStanding,
  type ConversationViewer,
} from '@work/domain/services/conversation-audience';
import {
  type Conversation,
  failuresSinceTurnedIn,
  lastAskIn,
  notesIn,
  openAskIn,
  reopenable,
  turnsToPeople,
  worksOn,
} from '@work/domain/services/conversations';
import {
  decides,
  deferralIn,
  moveDue,
  releasesMoveTo,
} from '@work/domain/services/deferred-moves';
import {
  blockedMoveTo,
  HandMoves,
  mayWaitAt,
} from '@work/domain/services/hand-moves';
import { handsOverOnWait } from '@work/domain/services/hand-over';
import {
  handedOverBy,
  type RunHandover,
} from '@work/domain/services/handed-over-by';
import {
  type MessageAddress,
  MessageEffect,
  type MessagedTask,
  TO_THE_TASK,
} from '@work/domain/services/message-effect';
import { Placement } from '@work/domain/services/placement';
import { type Outcome, ReactionFor } from '@work/domain/services/reaction-for';
import { SendBack } from '@work/domain/services/send-back';
import { openSetupList } from '@work/domain/services/setup-list';
import {
  type StationRound,
  stationRoundOf,
} from '@work/domain/services/station-round';
import { takesUpRun } from '@work/domain/services/taking-up';
import { UnknownOutcomes } from '@work/domain/services/unknown-outcomes';
import { anyUnread } from '@work/domain/services/unread';
import type { ActionKind } from '@work/domain/value-objects/action-kind';
import type { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import type { Anchor } from '@work/domain/value-objects/anchor.vo';
import type { ApprovalCheck } from '@work/domain/value-objects/approval-check';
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
import { AwaitedTurn } from '@work/domain/value-objects/awaited-turn.vo';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { BriefedTask } from '@work/domain/value-objects/briefed-task.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { ChatPullRequestStep } from '@work/domain/value-objects/chat-pull-request-step';
import { closeHappening } from '@work/domain/value-objects/close-happening';
import type { ConnectionAsk } from '@work/domain/value-objects/connection-ask.vo';
import { DeferredMove } from '@work/domain/value-objects/deferred-move.vo';
import type { RunDriver } from '@work/domain/value-objects/dispatch-subject';
import { DraftGeneration } from '@work/domain/value-objects/draft-generation.vo';
import { FirstResponder } from '@work/domain/value-objects/first-responder.vo';
import { FirstTurn } from '@work/domain/value-objects/first-turn.vo';
import type { GoalId } from '@work/domain/value-objects/goal-id.vo';
import type { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { HeldMark } from '@work/domain/value-objects/held-mark.vo';
import type { HoldEnd } from '@work/domain/value-objects/hold-end';
import type { HoldId } from '@work/domain/value-objects/hold-id.vo';
import type { HoldVerdict } from '@work/domain/value-objects/hold-verdict';
import type { IntegrationName } from '@work/domain/value-objects/integration-name.vo';
import type { LeftBecause } from '@work/domain/value-objects/left-because';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { Mark } from '@work/domain/value-objects/mark.vo';
import {
  BY_A_RUN,
  byAPerson,
  byTheLine,
  type Mover,
  NoteMove,
} from '@work/domain/value-objects/note-move.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import {
  type BranchPullRequest,
  GITHUB_CLOCK_SKEW_MS,
  type OpeningReconciliation,
  type UnknownOpening,
} from '@work/domain/value-objects/opening-reconciliation';
import { OwnedPullRequest } from '@work/domain/value-objects/owned-pull-request.vo';
import type { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import {
  closesAfter,
  isAfter,
  type KnownClose,
  type PullRequestClose,
} from '@work/domain/value-objects/pull-request-close';
import type { PullRequestStep } from '@work/domain/value-objects/pull-request-step';
import { PushedHead } from '@work/domain/value-objects/pushed-head.vo';
import type { RefUpdate } from '@work/domain/value-objects/ref-update.vo';
import { RequestedBase } from '@work/domain/value-objects/requested-base.vo';
import type { RequestedChange } from '@work/domain/value-objects/requested-change';
import type { ResolvedHandover } from '@work/domain/value-objects/resolved-handover.vo';
import { Resume } from '@work/domain/value-objects/resume.vo';
import { Resumption } from '@work/domain/value-objects/resumption.vo';
import type { ReviewComment } from '@work/domain/value-objects/review-comment.vo';
import {
  type ReviewedHead,
  ReviewedPullRequest,
} from '@work/domain/value-objects/reviewed-pull-request.vo';
import { RunNotStarted } from '@work/domain/value-objects/run-not-started.vo';
import type { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import type { SpotlightQuestion } from '@work/domain/value-objects/spotlight-question';
import type { Station } from '@work/domain/value-objects/station.vo';
import type { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import {
  TaskEnding,
  type TaskEndingState,
} from '@work/domain/value-objects/task-ending.vo';
import type { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskOrigin } from '@work/domain/value-objects/task-origin.vo';
import type { TaskPushRefusal } from '@work/domain/value-objects/task-push-refusal';
import type { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import type { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import type { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import type { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import type { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { Trail } from '@work/domain/value-objects/trail.vo';
import type { TurnHeads } from '@work/domain/value-objects/turn-heads.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { WorkingCopyRelease } from '@work/domain/value-objects/working-copy-release.vo';

export interface OpeningCandidates {
  readonly named: UserId | null;
  readonly lineDefault: UserId | null;
}

export interface OpenReviewComment {
  readonly at: NotePosition;
  readonly anchor: Anchor;
}

export interface ReviewCommentToReply {
  readonly pullRequest: PullRequestUrl;
  readonly repository: Repository;
  readonly reviewComment: ReviewComment;
}

export interface NewNote {
  readonly line: LineMap | null;
  readonly body: TaskNoteBody;
  // What Spotlight found under a station's note, which the body ends with.
  readonly notice?: string | null;
  readonly at: Date;
  readonly voice: Voice;
  readonly anchor?: Anchor | null;
  readonly form?: TaskNoteForm;
  readonly attachments?: readonly Attachment[];
  readonly approval?: Approval | null;
  readonly failure?: TaskFailure | null;
  readonly connectionAsk?: ConnectionAsk | null;
  readonly resumption?: Resumption | null;
  readonly suggestsClosing?: boolean;
  // A person stopped the run that asks it.
  readonly stopped?: boolean;
  // Why Spotlight asks it itself.
  readonly raisedFor?: SpotlightQuestion | null;
  readonly tagged?: readonly SpeakingAgent[];
  // Whether anybody can have written it.
  readonly fromOutside?: boolean;
  // The request that people decide on, where an agent says what it thinks of it.
  readonly viewOn?: NotePosition | null;
}

export interface HandMove {
  readonly mover: UserId;
  readonly reason?: string | null;
}

export interface CurrentApproval {
  readonly at: NotePosition;
  readonly approval: Approval;
}

export interface AskedToConnect {
  readonly task: Task;
  readonly asked: boolean;
}

export interface HeldMoveOn {
  readonly line: LineMap | null;
  readonly ranksAtHeldMove: readonly TaskRank[];
}

export interface Cleared {
  readonly task: Task;
  readonly check: ApprovalCheck;
}

export interface HoldStart {
  readonly id: HoldId;
  readonly by: UserId;
  readonly members: TeamMembers;
  readonly line: LineMap;
  readonly currentRunStarted: boolean;
  readonly at: Date;
}

// Services write the same markup in different ways.
const wordsOnly = (text: string): string =>
  text
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();

export class Task extends EventRecorder {
  private constructor(
    readonly id: TaskId,
    readonly workspaceId: WorkspaceId,
    readonly stationId: StationId,
    readonly title: TaskTitle,
    readonly branch: Branch,
    readonly description: TaskDescription | null,
    readonly rank: TaskRank,
    readonly currentRunId: RunId | null,
    readonly session: HarnessSession | null,
    readonly claimedBy: RunnerId | null,
    readonly notes: readonly TaskNote[],
    readonly createdAt: Date,
    readonly originStationId: StationId | null,
    readonly createdBy: UserId | null,
    readonly openedFrom: TaskOrigin,
    readonly reviewedPullRequest: ReviewedPullRequest | null,
    readonly heldMarks: readonly HeldMark[],
    readonly finishedAt: Date | null,
    readonly assignee: UserId | null,
    readonly attachments: readonly Attachment[],
    readonly proposedIn: ProposalOrigin | null,
    readonly draftGeneration: DraftGeneration = DraftGeneration.first(),
    readonly revision: TaskRevision = TaskRevision.first(),
    readonly version: number = 0,
    readonly awaitedTurn: AwaitedTurn | null = null,
    readonly answeredTurnAt: Date | null = null,
    readonly ownedPullRequests: readonly OwnedPullRequest[] = [],
    readonly pullRequestsHeldMove: DeferredMove | null = null,
    readonly holds: readonly Hold[] = [],
    readonly runNotStarted: RunNotStarted | null = null,
    readonly base: Branch | null = null,
    readonly pushedHeads: readonly PushedHead[] = [],
    readonly blockedBy: readonly TaskId[] = [],
    readonly completedBlockers: readonly TaskId[] = [],
    readonly agentCommands: readonly AgentCommand[] = [],
    // The agent that takes care of its questions: it started or proposed the task, or a person handed it over.
    readonly follower: SpeakingAgent | null = null,
    readonly firstResponder: FirstResponder | null = null,
    // The goal that its agent started it for.
    readonly goal: GoalId | null = null,
    // Text from outside led to the task. So the follower may only read, propose and answer for it, until a person hands the
    // task to an agent.
    readonly followerOnlyAnswers: boolean = false,
    // Its agent is the default agent of the line, and nobody chose that agent for this task.
    readonly isFollowedForLine = false,
    // Something outside opened it, or text from outside led to its proposal or to the chat that opened it. This never changes,
    // whoever follows the task. Null where nobody recorded it.
    readonly isLedFromOutside: boolean | null = false,
  ) {
    super();
  }

  static add(input: {
    line: LineMap;
    at: StationId;
    title: TaskTitle;
    description?: TaskDescription | null;
    attachments?: readonly Attachment[];
    rank: TaskRank;
    createdBy?: UserId | null;
    receivedFrom?: Happening | null;
    filedByMaintenance?: boolean;
    startedByAgent?: AgentStart | null;
    // The agent that proposed it, where a person accepted that. It answers for the task, which stays that person's.
    proposedBy?: SpeakingAgent | null;
    // Whether text from outside led to it. A proposal that does not say so counts as led by such text.
    ledFromOutside?: boolean;
    agentCommands?: readonly AgentCommand[];
    proposedIn?: ProposalOrigin | null;
    branch?: Branch | null;
    base?: RequestedBase | null;
    blockedBy?: readonly TaskId[];
    id?: TaskId;
    now: Date;
    newId: () => string;
  }): Task {
    const id = input.id ?? TaskId.of(input.newId());
    const blockers = Task.distinct(input.blockedBy ?? []);
    const station = Task.stationOn(
      input.line,
      Task.opensAt(input.line, input.at, blockers),
    );
    const branch = input.branch ?? Branch.for(id, input.title);
    const base = input.base?.taskBase ?? null;

    if (base?.equals(branch)) {
      throw new InvalidTaskTransitionError(
        `A task cannot start from its own branch ${branch.value}. Give it another base branch.`,
      );
    }

    if (station.isCompleted) {
      throw new InvalidTaskTransitionError(
        `A task cannot open at ${station.name.value}. That station ends its line.`,
      );
    }

    const createdBy = input.createdBy ?? null;
    const receivedFrom = input.receivedFrom ?? null;
    const startedByAgent = input.startedByAgent ?? null;
    const proposedIn = input.proposedIn ?? null;
    const isLedFromOutside =
      receivedFrom !== null ||
      (input.ledFromOutside ?? (proposedIn ? null : false));

    const task = new Task(
      id,
      input.line.workspaceId,
      station.id,
      input.title,
      branch,
      input.description ?? null,
      input.rank,
      null,
      null,
      null,
      [],
      input.now,
      station.id,
      createdBy,
      startedByAgent
        ? TaskOrigin.agent(startedByAgent.agent, startedByAgent.onItsOwn)
        : input.filedByMaintenance === true
          ? TaskOrigin.maintenance()
          : receivedFrom
            ? TaskOrigin.receivedFrom(receivedFrom)
            : TaskOrigin.person(),
      null,
      [],
      null,
      createdBy ?? startedByAgent?.askedBy ?? null,
      input.attachments ?? [],
      proposedIn,
      DraftGeneration.first(),
      TaskRevision.first(),
      0,
      null,
      null,
      [],
      null,
      [],
      null,
      base,
      [],
      blockers,
      [],
      Task.distinct(input.agentCommands ?? []),
      startedByAgent?.agent ?? input.proposedBy ?? null,
      null,
      startedByAgent?.goal ?? null,
      !startedByAgent &&
        (input.proposedBy ?? null) !== null &&
        isLedFromOutside !== false,
      false,
      isLedFromOutside,
    );

    task.record(
      new TaskOpened(
        task.id,
        task.workspaceId,
        input.line.teamId,
        input.line.id,
        task.stationId,
        createdBy,
        input.now,
        receivedFrom !== null,
        proposedIn,
      ),
    );

    return task;
  }

  static openedInChat(input: {
    line: LineMap;
    at: StationId;
    title: TaskTitle;
    description: TaskDescription | null;
    branch: Branch;
    base?: Branch | null;
    defaultBranch: Branch;
    rank: TaskRank;
    by: UserId;
    members: TeamMembers;
    chat: ChatId;
    ledFromOutside: boolean;
    hold: HoldId;
    now: Date;
    newId: () => string;
  }): Task {
    if (input.branch.equals(input.defaultBranch)) {
      throw new InvalidTaskTransitionError(
        `${input.branch.value} is the default branch. A task works on a branch of its own: push the change to a new branch and open a pull request.`,
      );
    }

    const added = Task.add({
      line: input.line,
      at: input.at,
      title: input.title,
      description: input.description,
      rank: input.rank,
      createdBy: input.by,
      ledFromOutside: input.ledFromOutside,
      branch: input.branch,
      base: input.base
        ? RequestedBase.of(input.base, [input.defaultBranch])
        : null,
      now: input.now,
      newId: input.newId,
    });
    const station = Task.stationOn(input.line, added.stationId);

    if (!station.harness) {
      throw new InvalidTaskTransitionError(
        `A chat cannot open a pull request at ${station.name.value}, where no agent works.`,
      );
    }

    return added.putOnHold({
      started: Hold.forChat({
        id: input.hold,
        by: input.by,
        chat: input.chat,
        stationId: added.stationId,
        at: input.now,
      }),
      line: input.line,
      members: input.members,
      body: TaskNoteBody.heldForChat(station.name),
      at: input.now,
    });
  }

  static opensAt(
    line: LineMap,
    at: StationId,
    blockedBy: readonly TaskId[],
  ): StationId {
    return blockedBy.length > 0 ? line.backlog.id : at;
  }

  static revisionsOfLatestRunHere(
    revision: TaskRevision,
  ): readonly TaskRevision[] {
    return revision.value === 0
      ? [revision]
      : [revision, TaskRevision.of(revision.value - 1)];
  }

  static rehydrate(input: {
    id: TaskId;
    workspaceId: WorkspaceId;
    stationId: StationId;
    title: TaskTitle;
    branch: Branch;
    description: TaskDescription | null;
    rank: TaskRank;
    currentRunId: RunId | null;
    session: HarnessSession | null;
    claimedBy: RunnerId | null;
    notes: readonly TaskNote[];
    createdAt: Date;
    originStationId: StationId | null;
    createdBy: UserId | null;
    openedFrom: TaskOrigin;
    reviewedPullRequest?: ReviewedPullRequest | null;
    heldMarks?: readonly HeldMark[];
    finishedAt: Date | null;
    assignee?: UserId | null;
    attachments?: readonly Attachment[];
    proposedIn?: ProposalOrigin | null;
    draftGeneration?: DraftGeneration;
    revision: TaskRevision;
    version: number;
    awaitedTurn?: AwaitedTurn | null;
    answeredTurnAt?: Date | null;
    ownedPullRequests?: readonly OwnedPullRequest[];
    pullRequestsHeldMove?: DeferredMove | null;
    holds?: readonly Hold[];
    runNotStarted?: RunNotStarted | null;
    base?: Branch | null;
    pushedHeads?: readonly PushedHead[];
    blockedBy?: readonly TaskId[];
    completedBlockers?: readonly TaskId[];
    agentCommands?: readonly AgentCommand[];
    follower?: SpeakingAgent | null;
    firstResponder?: FirstResponder | null;
    goal?: GoalId | null;
    followerOnlyAnswers?: boolean;
    isFollowedForLine?: boolean;
    // Null where nobody recorded it.
    isLedFromOutside: boolean | null;
  }): Task {
    if (input.followerOnlyAnswers && !input.follower) {
      throw new InconsistentStateError(
        'task',
        'has an agent that may only answer, yet none follows it',
      );
    }
    if (input.version < 0) {
      throw new InconsistentStateError('task', 'has a negative version');
    }
    if (input.runNotStarted && input.currentRunId !== null) {
      throw new InconsistentStateError(
        'task',
        'has a run yet notes that its run could not start',
      );
    }
    if (input.finishedAt !== null && input.currentRunId !== null) {
      throw new InconsistentStateError(
        'task',
        'is finished yet still has a current run',
      );
    }

    if (input.notes.some((note, place) => note.position.value !== place)) {
      throw new InconsistentStateError('task', 'has a gap in its trail');
    }

    const owned = input.ownedPullRequests ?? [];

    if (owned.length > 0 && input.reviewedPullRequest) {
      throw new InconsistentStateError(
        'task',
        'reviews a pull request and owns pull requests too',
      );
    }

    if (
      owned.some((each, at) =>
        owned.slice(at + 1).some((other) => other.url.equals(each.url)),
      )
    ) {
      throw new InconsistentStateError(
        'task',
        'owns the same pull request twice',
      );
    }

    if (input.reviewedPullRequest && !input.reviewedPullRequest.reviewedHead) {
      throw new InconsistentStateError(
        'task',
        'reviews a pull request whose head it cannot check out',
      );
    }

    if (input.pullRequestsHeldMove && owned.every((each) => each.settled)) {
      throw new InconsistentStateError(
        'task',
        'holds a move for its pull requests to close, yet all of them are closed',
      );
    }

    const holds = input.holds ?? [];
    const open = holds.filter((each) => each.open);

    if (open.length > 1) {
      throw new InconsistentStateError('task', 'has two open holds');
    }

    if (
      input.notes.filter((note) => note.form === 'held').length !== holds.length
    ) {
      throw new InconsistentStateError(
        'task',
        'does not note each of its holds once',
      );
    }

    const blockedBy = input.blockedBy ?? [];

    if (
      blockedBy.some(
        (each, at) =>
          each.equals(input.id) ||
          blockedBy.findIndex((other) => other.equals(each)) !== at,
      )
    ) {
      throw new InconsistentStateError(
        'task',
        'waits for itself, or for one task twice',
      );
    }

    const completedBlockers = input.completedBlockers ?? [];

    if (
      completedBlockers.some(
        (each, at) =>
          each.equals(input.id) ||
          blockedBy.some((open) => open.equals(each)) ||
          completedBlockers.findIndex((other) => other.equals(each)) !== at,
      )
    ) {
      throw new InconsistentStateError(
        'task',
        'names a completed blocker twice, or as one it still waits for',
      );
    }

    if (
      blockedBy.length > 0 &&
      (input.finishedAt !== null || input.currentRunId !== null)
    ) {
      throw new InconsistentStateError(
        'task',
        'waits for other tasks yet runs or is finished',
      );
    }

    const held = firstOf(open);

    if (
      held !== undefined &&
      (input.finishedAt !== null || !held.stationId.equals(input.stationId))
    ) {
      throw new InconsistentStateError(
        'task',
        'is on hold at a station it has left, or after it finished',
      );
    }

    const running = input.currentRunId;

    if (held !== undefined && running && !held.countsTurn(running)) {
      throw new InconsistentStateError(
        'task',
        'is on hold yet runs a line run',
      );
    }

    if (held !== undefined && !(input.assignee?.equals(held.by) ?? false)) {
      throw new InconsistentStateError(
        'task',
        'is on hold for one person and assigned to another',
      );
    }

    const task = new Task(
      input.id,
      input.workspaceId,
      input.stationId,
      input.title,
      input.branch,
      input.description,
      input.rank,
      input.currentRunId,
      input.session,
      input.claimedBy,
      input.notes,
      input.createdAt,
      input.originStationId,
      input.createdBy,
      input.openedFrom,
      input.reviewedPullRequest ?? null,
      input.heldMarks ?? [],
      input.finishedAt,
      input.assignee ?? null,
      input.attachments ?? [],
      input.proposedIn ?? null,
      input.draftGeneration ?? DraftGeneration.first(),
      input.revision,
      input.version,
      input.awaitedTurn ?? null,
      input.answeredTurnAt ?? null,
      owned,
      input.pullRequestsHeldMove ?? null,
      holds,
      input.runNotStarted ?? null,
      input.base ?? null,
      input.pushedHeads ?? [],
      blockedBy,
      completedBlockers,
      Task.distinct(input.agentCommands ?? []),
      input.follower ?? null,
      input.firstResponder ?? null,
      input.goal ?? null,
      input.followerOnlyAnswers ?? false,
      input.isFollowedForLine ?? false,
      input.isLedFromOutside,
    );

    if (task.isFollowedForLine && !task.follower) {
      throw new InconsistentStateError(
        'task',
        'is followed for its line, yet no agent follows it',
      );
    }

    if (task.firstResponder && !task.awaitingReview) {
      throw new InconsistentStateError(
        'task',
        'has an agent to answer first, yet asks nothing',
      );
    }

    if (
      task.awaitedTurn &&
      !(task.hasCurrentRun(task.awaitedTurn.runId) && task.awaitingReview)
    ) {
      throw new InconsistentStateError(
        'task',
        'awaits the turn of a run it does not hold, or awaits no person',
      );
    }

    return task;
  }

  assertAssignedTo(person: UserId | null): void {
    const same = person
      ? this.assignee?.equals(person) === true
      : this.assignee === null;

    if (!same) {
      throw new TaskChangedMeanwhileError();
    }
  }

  assertBlockedBy(blockers: readonly TaskId[]): void {
    const same =
      blockers.length === this.blockedBy.length &&
      blockers.every((each) =>
        this.blockedBy.some((blocker) => blocker.equals(each)),
      );

    if (!same) {
      throw new TaskChangedMeanwhileError();
    }
  }

  assertRevision(revision: TaskRevision): Task {
    if (!this.revision.equals(revision)) {
      throw new StaleTaskRevisionError(
        this.id.value,
        revision.value,
        this.revision.value,
      );
    }

    return this;
  }

  isAtRevision(revision: TaskRevision): boolean {
    return this.revision.equals(revision);
  }

  moveTo(
    line: LineMap,
    to: StationId,
    rank: TaskRank,
    newNote: NewNote,
    handMove: HandMove,
    turnHeads: readonly TurnHeads[] = [],
  ): Task {
    const hold = this.openHold;
    const into = Task.stationOn(line, to);

    this.assertHandMoveAllowed(line, into, handMove.mover);

    if (hold && this.stationId.equals(to)) {
      this.assertNotOnHold('move it within its station');
    }

    const next: HoldEnd = into.isCompleted ? 'finish' : 'move-on';
    const ending = hold
      ? this.endedHold({
          hold,
          line,
          next,
          into,
          summary: null,
          verdict: null,
          turnHeads,
          voice: Voice.person(handMove.mover),
          at: newNote.at,
        })
      : null;
    const moved = ending
      ? this.recordedResume(
          ending.closed.relocated(
            line,
            to,
            rank,
            ending.newNote,
            handMove,
            byAPerson(handMove.mover, handMove.reason),
          ),
          ending.ended,
          next,
          line,
        ).toldChatItLeft(ending.ended, line, newNote.at)
      : this.relocated(
          line,
          to,
          rank,
          newNote,
          handMove,
          byAPerson(handMove.mover, handMove.reason),
        ).detachRun(this.currentRunId);

    moved.record(
      new TaskActedOn(
        this.id,
        this.workspaceId,
        this.stationId,
        this.actionOfMoveInto(line, into),
        handMove.mover,
        this.lastRun,
        newNote.at,
        null,
        this.noteAddedBy(moved),
      ),
    );

    return moved;
  }

  react(
    line: LineMap,
    to: StationId,
    rank: TaskRank,
    newNote: NewNote,
    mover: Mover = byTheLine(),
  ): Task {
    if (!this.movableByHappeningTo(line, to)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has a run in progress. A happening can move it only to the completed station, or while its run waits on a person's answer to a question.`,
      );
    }

    return this.chatHoldFinishedBy(line, newNote)
      .relocated(line, to, rank, newNote, null, mover)
      .detachRun(this.currentRunId);
  }

  movableByHappeningTo(line: LineMap, to: StationId): boolean {
    return (
      (!this.onHold || this.finishesChatHoldAt(line, to)) &&
      (!this.running || line.completed.id.equals(to) || this.waitsOnAQuestion)
    );
  }

  private finishesChatHoldAt(line: LineMap, to: StationId): boolean {
    return (
      (this.openHold?.chat ?? null) !== null && line.completed.id.equals(to)
    );
  }

  private chatHoldFinishedBy(line: LineMap, newNote: NewNote): Task {
    const hold = this.openHold;

    if (!hold?.chat) {
      return this;
    }

    const ending = this.endedHold({
      hold,
      line,
      next: 'finish',
      into: line.completed,
      summary: null,
      verdict: null,
      turnHeads: [],
      voice: Voice.world(),
      at: newNote.at,
    });
    const finished = this.recordedResume(
      ending.closed.noted(ending.newNote, 'passed'),
      ending.ended,
      'finish',
      line,
      null,
    );

    finished.record(
      new TaskNotedForChat(
        this.id,
        this.workspaceId,
        hold.chat,
        newNote.body.value,
        false,
        canBeWrittenByAnybody(newNote),
        newNote.at,
      ),
    );

    return finished;
  }

  // Why this agent cannot answer now what the task asks. Null where it can.
  answerDenied(agent: AgentId, at: Date): AnswerDenied | null {
    return (
      this.askDenied(agent) ??
      (this.isLate(agent, at) ? ('with-people' as const) : null)
    );
  }

  // The same, whenever the answer comes.
  private askDenied(agent: AgentId): AnswerDenied | null {
    const ask = this.pendingAsk;

    if (!ask) {
      return 'asks-nothing';
    }

    if (this.onHold || !this.waitsOnAQuestion) {
      return 'for-a-person';
    }

    return AgentsAnswers.wanted(this.notes, ask, agent)
      ? null
      : this.answersWithheld;
  }

  // Why a person answers what the task asks, unless they tag an agent there.
  private get answersWithheld(): Withheld | null {
    const ask = this.pendingAsk;
    const open = this.openConversation;

    return ask && open
      ? AgentsAnswers.withheld({
          notes: this.notes,
          conversation: notesIn(open, this.notes),
          ask,
        })
      : null;
  }

  // What went wrong again since somebody last let the work go on here.
  private get troubleAgain(): TaskNote | null {
    const ask = this.pendingAsk;
    const open = this.openConversation;

    return ask && open
      ? AgentsAnswers.troubleAgain(notesIn(open, this.notes), ask)
      : null;
  }

  // The 15 minutes bind the agent that had the question first, also once another one follows the task. Whoever takes it
  // over keeps what it could do before.
  private isLate(agent: AgentId, at: Date): boolean {
    const ask = this.pendingAsk;

    // A question from before Spotlight noted that.
    const first = ask?.askedFirst ?? this.firstResponder;

    return (
      ask !== null &&
      first !== null &&
      first.is(agent) &&
      first.isOver(at) &&
      !AgentsAnswers.wanted(this.notes, ask, agent)
    );
  }

  get waitsOnAQuestion(): boolean {
    return ConversationAudience.asksAQuestion(this.pendingAsk);
  }

  deferMove(
    line: LineMap,
    to: StationId,
    newNote: NewNote,
    because: {
      readonly why: string | null;
      readonly happening: Happening | null;
    } = {
      why: null,
      happening: null,
    },
  ): Task {
    const hold = this.openHold;
    const move = DeferredMove.moveTo(to, because.why, because.happening);

    if (hold && this.stationId.equals(to)) {
      return this.heldAside(newNote);
    }

    if (hold) {
      return this.heldAside({
        ...newNote,
        body: TaskNoteBody.movesOnResume(
          Task.stationOn(line, to).name,
          newNote.body,
          move.lapsesWithOpenPullRequest,
        ),
      }).with({
        holds: this.replacedHold(hold.holdingMove(move)),
      });
    }

    if (!this.running) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has no run in progress. There is no move to defer.`,
      );
    }

    if (this.stationId.equals(to)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is already at that station.`,
      );
    }

    if (line.completed.id.equals(to)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} cannot defer a move to the end of its line. That move ends its run.`,
      );
    }

    return this.noted(newNote, 'message', move);
  }

  get moveHeldTo(): StationId | null {
    return this.pullRequestsHeldMove?.to ?? null;
  }

  get deferredMoveTo(): StationId | null {
    return this.deferredMove?.to ?? null;
  }

  private get deferredMove(): DeferredMove | null {
    return (
      deferralIn(this.notes, !this.pullRequestsSettled)?.deferredMove ?? null
    );
  }

  // The move that the hold kept for when the line resumes.
  private moveKeptBy(hold: Hold | null): DeferredMove | null {
    return moveDue(hold?.heldMove ?? null, !this.pullRequestsSettled);
  }

  // Who makes the deferred move: the line, for the happening that deferred it.
  private get deferredMover(): Mover {
    return this.deferredMove?.mover ?? byTheLine();
  }

  moveAsDeferred(
    by: RunId,
    line: LineMap,
    to: StationId,
    rank: TaskRank,
    ending: { newNote: NewNote; handover: ResolvedHandover },
  ): Task {
    this.assertNoOtherRun(by, 'make its deferred move');

    if (!this.deferredMoveTo?.equals(to)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has no deferred move to that station.`,
      );
    }

    const raised =
      ending.handover.kind === 'review' ? ending.handover.failure : null;
    const failure =
      raised?.following(this.openFailure?.failure ?? null) ?? null;
    const failing = failure
      ? this.failing(failure, by, ending.newNote.at, line.teamId)
      : this;

    const moved = failing.relocated(
      line,
      to,
      rank,
      {
        ...ending.newNote,
        body: TaskNoteBody.movedAsDeferred(
          Task.stationOn(line, to).name,
          ending.handover.account,
        ),
        // Only a pass's account carries what Spotlight found under the note.
        notice:
          ending.handover.kind === 'pass'
            ? (ending.handover.notice ?? null)
            : null,
        form: failure ? 'failure' : 'words',
        failure,
      },
      null,
      this.deferredMover,
    );

    moved.record(
      new TaskPassed(
        this.id,
        this.workspaceId,
        by,
        this.stationId,
        to,
        ending.newNote.at,
      ),
    );

    return moved;
  }

  private get openFailure(): TaskNote | undefined {
    const open = this.trail.open;

    return open
      ? notesIn(open, this.notes)
          .reverse()
          .find((note) => note.failure !== null)
      : undefined;
  }

  private toldSinceTurned(failure: TaskFailure): boolean {
    const open = this.trail.open;

    return (
      open !== null &&
      failuresSinceTurnedIn(notesIn(open, this.notes)).some((each) =>
        each.sameAs(failure),
      )
    );
  }

  private turnedToPeopleSince(earlier: TaskNote): boolean {
    return this.notes.some(
      (note) =>
        turnsToPeople(note.kind) &&
        !note.position.isAtOrBefore(earlier.position),
    );
  }

  private lastAskUnread(): Task {
    const open = this.trail.open;
    const asked = open ? lastAskIn(notesIn(open, this.notes)) : null;

    return this.with({
      notes: this.notes.map((note) =>
        note === asked ? note.unreadAgain() : note,
      ),
    });
  }

  private relocated(
    line: LineMap,
    to: StationId,
    rank: TaskRank,
    newNote: NewNote,
    handMove: HandMove | null,
    mover: Mover,
  ): Task {
    const from = Task.stationOn(line, this.stationId);
    const into = Task.stationOn(line, to);

    this.assertNotAtStation(into.id);
    this.assertNotOnHold('move it');
    this.assertNotBlockedFrom(into);

    const takesOwnership =
      handMove !== null &&
      !this.assignee &&
      from.isBacklog &&
      into.isAgentStation;

    const moved = this.with({
      stationId: into.id,
      rank,
      currentRunId: null,
      session: null,
      claimedBy: null,
      ...this.appendNote(newNote, 'passed', null, NoteMove.to(into.id, mover)),
      finishedAt: into.isCompleted ? newNote.at : null,
      ...(takesOwnership ? { assignee: handMove.mover } : {}),
      revision: this.revision.next(),
      pullRequestsHeldMove: null,
    }).acknowledgeNotesAt(newNote.at);

    moved.record(
      new TaskMoved(
        moved.id,
        moved.workspaceId,
        { id: from.id, key: from.key },
        { id: into.id, key: into.key },
        newNote.at,
      ),
    );

    if (!into.isCompleted) {
      return moved;
    }

    moved.record(
      new TaskFinished(moved.id, moved.workspaceId, into.id, newNote.at),
    );
    moved.record(
      new TaskCompleted(moved.id, moved.workspaceId, into.id, newNote.at),
    );

    if (!this.finished) {
      moved.reportEnding('completed', newNote.at, {
        by: handMove?.mover ?? null,
      });
    }

    return moved.blockedOnlyBy([], handMove?.mover ?? null);
  }

  reorderTo(rank: TaskRank): Task {
    if (this.rank.equals(rank)) {
      return this;
    }

    const reordered = this.with({ rank });

    reordered.record(
      new TaskReordered(this.id, this.workspaceId, this.stationId, rank),
    );

    return reordered;
  }

  placeAt(
    line: LineMap,
    to: StationId,
    rank: TaskRank,
    newNote: NewNote,
    handMove: HandMove,
    turnHeads: readonly TurnHeads[] = [],
  ): { readonly task: Task; readonly moved: boolean } {
    return this.stationId.equals(to)
      ? { task: this.reorderTo(rank), moved: false }
      : {
          task: this.moveTo(line, to, rank, newNote, handMove, turnHeads),
          moved: true,
        };
  }

  get startsOver(): boolean {
    return (
      !this.finished &&
      !this.onHold &&
      !this.blocked &&
      (this.currentRunId !== null || this.session !== null)
    );
  }

  startOver(line: LineMap, newNote: NewNote): Task {
    const station = Task.stationOn(line, this.stationId);

    if (!station.harness) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is at ${station.name.value}, where no agent runs. There is no run to start over.`,
      );
    }

    this.assertNotOnHold('start its run over');

    if (!this.startsOver) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has no run to start over. It is finished, blocked, or its next run starts fresh already.`,
      );
    }

    const started = this.with({
      currentRunId: null,
      session: null,
      claimedBy: null,
      runNotStarted: null,
      ...this.appendNote(newNote, 'passed'),
      revision: this.revision.next(),
      startedOverByAPerson: true,
    })
      .acknowledgeNotesAt(newNote.at)
      .detachRun(this.currentRunId);

    // The task's open sandbox would take its next run, in the image it was opened with.
    started.record(new TaskStartedOver(this.id, this.workspaceId));

    return started;
  }

  assignedOnOpening(candidates: OpeningCandidates, members: TeamMembers): Task {
    const first = [candidates.named, candidates.lineDefault].find(
      (each): each is UserId => each !== null && members.includes(each),
    );

    return first ? this.assign(first, members) : this;
  }

  assignedIfMember(userId: UserId, members: TeamMembers): Task {
    return members.includes(userId) ? this.assign(userId, members) : this;
  }

  // Somebody gives the task to a person on the team. Who has it already keeps it, also while they are suspended.
  giveTo(userId: UserId, members: TeamMembers, actors: TeamActors): Task {
    const given = this.assign(userId, members);

    if (given !== this && !actors.includes(userId)) {
      throw new AssigneeWithoutAccessError();
    }

    return given;
  }

  assign(userId: UserId, members: TeamMembers): Task {
    if (!members.includes(userId)) {
      throw new NotATeamMemberError();
    }

    return this.assignedTo(userId);
  }

  unassign(): Task {
    return this.assignedTo(null);
  }

  answerAs(
    answerer: ConversationViewer,
    from: NotePosition,
    newNote: NewNote,
    decision: ApprovalDecision | null = null,
    edits: ApprovalEdits | null = null,
    decides: NotePosition | null = null,
  ): Task {
    const answered = this.actedOnBy(
      answerer,
      newNote.voice,
      'answer',
      (team, conversant) => ConversationAudience.mayAnswer(team, conversant),
    ).answer(from, newNote, decision, edits, decides);

    if (this.follower) {
      answered.record(this.toldAnswer(this.follower, newNote.at));
    }

    return answered;
  }

  resolveAs(
    resolver: ConversationViewer,
    from: NotePosition,
    newNote: NewNote,
  ): Task {
    return this.actedOnBy(
      resolver,
      newNote.voice,
      'resolve',
      (team, conversant) => ConversationAudience.mayResolve(team, conversant),
    ).resolveAt(from, newNote);
  }

  reopenAs(
    reopener: ConversationViewer,
    from: NotePosition,
    newNote: NewNote,
  ): Task {
    this.assertMay(reopener, newNote.voice, 'reopen', (team, conversant) =>
      ConversationAudience.mayAnswer(team, conversant),
    );

    return this.reopenAt(from, newNote);
  }

  private actedOnBy(
    viewer: ConversationViewer,
    voice: Voice,
    action: TeamAction,
    may: (team: TeamStanding, conversant: Conversant) => boolean,
  ): Task {
    const conversant = this.assertMay(viewer, voice, action, may);

    return conversant.standing === 'team' && !conversant.drives
      ? this.assignedTo(viewer.person)
      : this;
  }

  private assertMay(
    viewer: ConversationViewer,
    voice: Voice,
    action: TeamAction,
    may: (team: TeamStanding, conversant: Conversant) => boolean,
  ): Conversant {
    this.assertSends(viewer, voice);

    const conversant = this.conversantOf(viewer);

    if (!may(viewer.team, conversant)) {
      throw viewer.actors.assigneeWhoCounts(this.assignee)
        ? new AssignedToAnotherPersonError(this.id.value)
        : new NotOnTheTeamAskedError(this.id.value, action);
    }

    return conversant;
  }

  private assertSends(sender: ConversationViewer, voice: Voice): void {
    this.assertSpeaksFor(sender, voice);
    sender.team.assertActsOnTasks(() => new UnknownTaskError(this.id.value));
  }

  private assertSpeaksFor(viewer: ConversationViewer, voice: Voice): void {
    if (!voice.isPerson || !(voice.author?.equals(viewer.person) ?? false)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} got a note that is not in the voice of the person who sent it.`,
      );
    }
  }

  // A task on hold stays with the person who holds it, whoever answers.
  private claimedOnAnswer(
    person: UserId | null,
    members: TeamMembers,
    actors: TeamActors | null,
  ): Task {
    if (this.onHold) {
      return this;
    }

    const assignee = actors
      ? actors.assigneeWhoCounts(this.assignee)
      : this.assignee;

    return person && assignee === null
      ? this.assignedIfMember(person, members)
      : this;
  }

  private assignedTo(assignee: UserId | null): Task {
    const hold = this.openHold;

    if (hold && !(assignee?.equals(hold.by) ?? false)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is on hold. It stays assigned to the person who holds it until the line resumes.`,
      );
    }

    const unchanged = assignee
      ? (this.assignee?.equals(assignee) ?? false)
      : this.assignee === null;

    if (unchanged) {
      return this;
    }

    const assigned = this.with({ assignee });
    assigned.record(new TaskAssigned(this.id, this.workspaceId, assignee));

    return assigned;
  }

  recordPullRequest(
    by: RunId,
    url: PullRequestUrl,
    at: Date,
    line: LineMap,
  ): Task {
    this.assertNoOtherRun(by, 'open a pull request for it');

    if (this.reviewing) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} reviews a pull request. It cannot open one.`,
      );
    }

    return this.ownedPullRequest(url, at, line);
  }

  /**
   * Settles an opening whose outcome Spotlight did not learn. Where the task has its pull request in the repository, the call was an edit, which is safe to send again.
   * Otherwise it needs the newest pull request GitHub has from the task's branch (`lookedUp`; null asks for it). An opening that took effect made the newest one, so none, or a closed one older than the claim, means nothing opened.
   * A newer one is the run's only where a bot opened it as asked: open, with the title asked for, against the task's base. Anything else, an older one still open included, stays unknown.
   */
  reconcileOpening(
    by: RunId,
    opening: UnknownOpening,
    lookedUp: { readonly newest: BranchPullRequest | null } | null,
    at: Date,
    line: LineMap,
  ): OpeningReconciliation<Task> {
    if (this.pullRequestIn(opening.repository)) {
      return { kind: 'not-opened' };
    }

    if (!lookedUp) {
      return { kind: 'look-up' };
    }

    const { newest } = lookedUp;

    if (!newest) {
      return { kind: 'not-opened' };
    }

    if (
      newest.openedAt.getTime() <
      opening.startedAt.getTime() - GITHUB_CLOCK_SKEW_MS
    ) {
      return newest.open ? { kind: 'unknown' } : { kind: 'not-opened' };
    }

    const asked =
      newest.open &&
      newest.authorIsBot &&
      newest.title === opening.title &&
      (newest.url.repository?.equals(opening.repository) ?? false) &&
      (this.base === null || newest.base === this.base.value);

    return asked
      ? {
          kind: 'opened',
          task: this.recordPullRequest(by, newest.url, at, line),
          pullRequest: newest.url,
        }
      : { kind: 'unknown' };
  }

  /** Whether Spotlight still opens the pull request GitHub's API limit kept a run from opening in the repository: not once the task finished, reviews another's, or has one there. */
  takesHeldPullRequestIn(repository: Repository): boolean {
    return (
      !this.finished &&
      !this.reviewing &&
      this.pullRequestIn(repository) === null
    );
  }

  /** Spotlight opened the pull request a run asked for once GitHub's API limit reset; the run may have ended since. */
  heldPullRequestOpened(url: PullRequestUrl, at: Date, line: LineMap): Task {
    const repository = url.repository;

    if (!repository || !this.takesHeldPullRequestIn(repository)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} takes no held pull request in ${repository?.value ?? url.value}.`,
      );
    }

    return this.ownedPullRequest(url, at, line);
  }

  heldFor(chat: ChatId): boolean {
    return this.openHold?.chat?.equals(chat) ?? false;
  }

  wasHeldFor(chat: ChatId): boolean {
    return this.holds.some((each) => each.chat?.equals(chat) ?? false);
  }

  chatPullRequestStep(
    chat: ChatId,
    repository: Repository,
    line: LineMap | null,
    named: { base: Branch | null; defaultBranch: Branch } | null = null,
  ): ChatPullRequestStep {
    const branch = this.branch;

    if (!line || !this.wasHeldFor(chat)) {
      return {
        kind: 'refused',
        refusal: { kind: 'branch-of-another-task', branch },
      };
    }

    if (!this.heldFor(chat)) {
      return {
        kind: 'refused',
        refusal: {
          kind: 'branch-of-released-task',
          branch,
          completed: this.finished,
        },
      };
    }

    if (named?.base && !this.startsFrom(named.base, named.defaultBranch)) {
      return {
        kind: 'refused',
        refusal: { kind: 'base-differs-from-task', branch, base: this.base },
      };
    }

    const known = this.pullRequestIn(repository);

    if (known) {
      return { kind: 'known', url: known };
    }

    return line.names(repository)
      ? { kind: 'open', line }
      : {
          kind: 'refused',
          refusal: {
            kind: 'branch-off-the-line',
            branch,
            line: line.name,
            repository,
          },
        };
  }

  recordChatPullRequest(
    chat: ChatId,
    url: PullRequestUrl,
    at: Date,
    line: LineMap,
  ): Task {
    if (!this.wasHeldFor(chat)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} was never on hold for chat ${chat.value}. The chat cannot open its pull request.`,
      );
    }

    return this.ownedPullRequest(url, at, line);
  }

  recordBranchPullRequest(
    pullRequest: { readonly url: PullRequestUrl; readonly open: boolean },
    at: Date,
    line: LineMap,
  ): Task {
    const { url } = pullRequest;
    const repository = url.repository;

    if (
      !pullRequest.open ||
      this.reviewing ||
      !repository ||
      !line.names(repository) ||
      this.pullRequests.some((each) => each.equals(url))
    ) {
      return this;
    }

    return this.owning(url, at, line).addMessage({
      line: null,
      body: TaskNoteBody.branchPullRequest(url),
      at,
      voice: Voice.world(),
      fromOutside: false,
    });
  }

  // A pull request from the task's branch that Spotlight found by asking GitHub is taken as its lost webhook would have reported it while open, so its close then reaches the task.
  recordFoundBranchPullRequest(
    url: PullRequestUrl,
    at: Date,
    line: LineMap,
  ): Task {
    return this.recordBranchPullRequest({ url, open: true }, at, line);
  }

  private ownedPullRequest(url: PullRequestUrl, at: Date, line: LineMap): Task {
    if (
      this.ownsPullRequest(url) ||
      (url.repository !== null && this.pullRequestIn(url.repository) !== null)
    ) {
      return this;
    }

    return this.owning(url, at, line);
  }

  private owning(url: PullRequestUrl, at: Date, line: LineMap): Task {
    const opened = this.markedBy(Mark.pullRequest(url), at).with({
      ownedPullRequests: [
        ...this.ownedPullRequests,
        OwnedPullRequest.of(url, at),
      ],
    });
    opened.record(
      new PullRequestOpened(
        opened.id,
        opened.workspaceId,
        line.teamId,
        url,
        at,
      ),
    );

    return opened;
  }

  reviews(
    url: PullRequestUrl,
    by: { outside: boolean },
    line: LineMap,
    at: Date,
  ): Task {
    if (this.ownedPullRequests.length > 0 || this.reviewedPullRequest) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has its own pull request. It cannot review another.`,
      );
    }

    if (!line.stationAt(this.stationId)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is not on line ${line.key.value}.`,
      );
    }

    const reviewed = ReviewedPullRequest.of(url, by);

    if (!reviewed.reviewedHead) {
      throw new UnreviewablePullRequestError(url.value);
    }

    const reviewing = this.markedBy(Mark.review(url), at).with({
      reviewedPullRequest: reviewed,
    });
    reviewing.record(
      new PullRequestReviewTaken(
        reviewing.id,
        reviewing.workspaceId,
        line.teamId,
        url,
      ),
    );

    return reviewing;
  }

  reviewsOpenOn(line: LineMap, url: PullRequestUrl): boolean {
    return (
      (this.reviewedPullRequest?.url.equals(url) ?? false) &&
      line.stationAt(this.stationId) !== null &&
      !line.completed.id.equals(this.stationId)
    );
  }

  get pullRequests(): readonly PullRequestUrl[] {
    return this.ownedPullRequests.map((each) => each.url);
  }

  get openedAPullRequest(): boolean {
    return this.ownedPullRequests.length > 0;
  }

  // Whether the task had opened a pull request of its own by then, as a run that started then saw it.
  openedAPullRequestBefore(at: Date): boolean {
    return this.ownedPullRequests.some(
      (each) => each.openedAt.getTime() < at.getTime(),
    );
  }

  get openPullRequests(): readonly PullRequestUrl[] {
    return this.ownedPullRequests
      .filter((each) => each.open)
      .map((each) => each.url);
  }

  // The open pull requests, opened before the time, that the task waits on with no run of its own, finished at the end of its line or not, until it is completed. A merge or close that GitHub never reported leaves the task waiting on them, and its dependents with it.
  pullRequestsAwaitedSince(
    before: Date,
    line: LineMap,
  ): readonly PullRequestUrl[] {
    if (this.running || this.completedOn(line)) {
      return [];
    }

    return this.ownedPullRequests
      .filter((each) => each.open && each.openedAt.getTime() < before.getTime())
      .map((each) => each.url);
  }

  // The repositories the task pushed its branch to in the window, while it knows no pull request of its own and waits with no run until it is completed. A pull request opened from the branch whose webhook never came leaves it waiting.
  branchPushesAwaitingPullRequest(
    window: { readonly since: Date; readonly before: Date },
    line: LineMap,
  ): readonly Repository[] {
    if (
      this.running ||
      this.reviewing ||
      this.ownedPullRequests.length > 0 ||
      this.completedOn(line)
    ) {
      return [];
    }

    return this.pushedHeads
      .filter(
        (each) =>
          each.pushedAt.getTime() >= window.since.getTime() &&
          each.pushedAt.getTime() < window.before.getTime() &&
          line.names(each.repository),
      )
      .map((each) => each.repository);
  }

  ownsPullRequest(url: PullRequestUrl): boolean {
    return this.pullRequests.some((each) => each.equals(url));
  }

  private hasPullRequest(url: PullRequestUrl): boolean {
    return (
      (this.reviewedPullRequest?.url.equals(url) ?? false) ||
      this.ownsPullRequest(url)
    );
  }

  hasRouted(close: PullRequestClose): boolean {
    return this.owned(close.url)?.hasRouted(close) ?? false;
  }

  leftBehind(close: PullRequestClose): boolean {
    return this.owned(close.url)?.leftBehind(close) ?? false;
  }

  // The last of the other closes, where it came after this one and says where the task goes on the line. Its happening can be told already, or still to come.
  laterCloseThatDecides(
    close: PullRequestClose,
    line: LineMap,
  ): KnownClose | null {
    return this.lastThatDecides(this.closesAfter(close), line);
  }

  // Of all closes, this one among them. It can say nothing itself, as a merge the line has no rule for: then an earlier one decides.
  private lastCloseThatDecides(
    close: PullRequestClose,
    line: LineMap,
  ): KnownClose | null {
    const later = this.laterCloseThatDecides(close, line);

    if (later) {
      return later;
    }

    return decides({ line, at: this.stationId, merged: close.merged })
      ? { ...close, told: this.hasRouted(close) }
      : this.lastThatDecides(
          this.ownedPullRequests.flatMap(({ url, lastClose }) =>
            lastClose && !url.equals(close.url) ? [lastClose] : [],
          ),
          line,
        );
  }

  private lastThatDecides(
    closes: readonly KnownClose[],
    line: LineMap,
  ): KnownClose | null {
    return closes
      .filter(({ merged }) => decides({ line, at: this.stationId, merged }))
      .reduce<KnownClose | null>(
        (last, each) => (last && closesAfter(last, each) ? last : each),
        null,
      );
  }

  private closesAfter(close: PullRequestClose): readonly KnownClose[] {
    const at = close.at ?? this.recordedTimeOf(close);

    return this.ownedPullRequests.flatMap(({ url, lastClose }) =>
      lastClose &&
      !url.equals(close.url) &&
      closesAfter(lastClose, { merged: close.merged, at })
        ? [lastClose]
        : [],
    );
  }

  // The recorded close of another kind is another close.
  private recordedTimeOf({ url, merged }: PullRequestClose): Date | null {
    const recorded = this.owned(url);

    return recorded?.merged === merged ? recorded.closedAt : null;
  }

  private owned(url: PullRequestUrl): OwnedPullRequest | undefined {
    return this.ownedPullRequests.find((each) => each.url.equals(url));
  }

  keepsUnsettledPullRequestBeside(closed: PullRequestUrl): boolean {
    return this.ownedPullRequests.some(
      (each) => !each.settled && !each.url.equals(closed),
    );
  }

  mergedPullRequestBeside(closed: PullRequestUrl): boolean {
    return this.ownedPullRequests.some(
      (each) => each.merged && !each.url.equals(closed),
    );
  }

  private get pullRequestsSettled(): boolean {
    return this.ownedPullRequests.every((each) => each.settled);
  }

  holdMoveUntilPullRequestsClose(
    move: DeferredMove,
    closed: PullRequestClose,
    newNote: NewNote,
  ): Task {
    if (!this.keepsUnsettledPullRequestBeside(closed.url)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has no other open pull request. Nothing holds its move.`,
      );
    }

    this.assertNotAtStation(move.to);

    return this.addMessage(newNote)
      .routedClose(closed)
      .with({ pullRequestsHeldMove: move });
  }

  pullRequestClosed(
    url: PullRequestUrl,
    at: Date,
    heldMoveOn: HeldMoveOn,
    merged = false,
    stateAt: Date = at,
  ): Task {
    const owned = this.ownedPullRequests.find((each) => each.url.equals(url));

    const changed = owned?.closed(at, merged, stateAt);

    if (!owned || !changed || changed === owned) {
      return this;
    }

    const closed = this.withOwned(changed);

    // A later close of one already closed only says when it last closed.
    if (!owned.open && !merged) {
      return closed;
    }

    closed.record(new TaskPullRequestClosed(this.id, this.workspaceId, url));

    if (!closed.pullRequestsSettled) {
      return closed;
    }

    const on = { ...heldMoveOn, at };
    const close = { url, merged, at };

    return this.pullRequestsSettled || closed.pullRequestsHeldMove
      ? closed.releasedHeldMove(close, on)
      : closed.askedAboutToldClose(close, on);
  }

  private releasedHeldMove(
    close: PullRequestClose,
    on: HeldMoveOn & { readonly at: Date },
  ): Task {
    const held = this.pullRequestsHeldMove;

    if (!held) {
      return this;
    }

    const released = this.with({ pullRequestsHeldMove: null });
    const destination = on.line?.stationAt(held.to);

    if (
      !on.line ||
      !destination ||
      destination.id.equals(this.stationId) ||
      !releasesMoveTo(held.to, {
        line: on.line,
        at: this.stationId,
        merged: (this.laterCloseThatDecides(close, on.line) ?? close).merged,
      })
    ) {
      return released;
    }

    const body = TaskNoteBody.movedWhenPullRequestsClosed(destination.name);
    const last = this.lastCloseThatDecides(close, on.line);
    const outcome = ReactionFor.movingTo(
      released,
      destination,
      { line: on.line, body, anchor: null },
      close,
      {
        body,
        asks:
          last && !last.merged
            ? TaskNoteBody.closedUnmergedAndMoved(
                destination.name,
                TaskNoteBody.closeOf(last),
              )
            : null,
        why: held.why,
        happening: held.happening,
      },
    );

    return (
      released.reactTo(outcome, {
        at: on.at,
        voice: Voice.world(),
        fromOutside: false,
        attachments: [],
        ranksAtDestination: on.ranksAtHeldMove,
        members: TeamMembers.of([]),
      }) ?? released
    );
  }

  // A merge that the line has no rule for says nothing as it is told. Where the close that decides was told before and keeps the task here, nothing else would ask about it.
  private askedAboutToldClose(
    close: PullRequestClose,
    on: HeldMoveOn & { readonly at: Date },
  ): Task {
    if (
      !on.line ||
      on.line.completed.id.equals(this.stationId) ||
      decides({
        line: on.line,
        at: this.stationId,
        merged: close.merged,
      })
    ) {
      return this;
    }

    const last = this.lastCloseThatDecides(close, on.line);

    // Without a rule for it, a person was asked as it was told.
    if (
      !last?.told ||
      !on.line
        .reactionTo(closeHappening(last.merged), this.stationId)
        ?.to.equals(this.stationId)
    ) {
      return this;
    }

    return (
      this.reactTo(
        ReactionFor.decidedBy(
          last,
          this,
          { line: on.line, body: TaskNoteBody.closeOf(last), anchor: null },
          close,
        ),
        {
          at: on.at,
          voice: Voice.world(),
          fromOutside: false,
          attachments: [],
          ranksAtDestination: [],
          members: TeamMembers.of([]),
        },
      ) ?? this
    );
  }

  // The close that leaves no pull request unsettled decides for all of them. One that came before another whose happening is still to come decides nothing.
  private routedClose(close: PullRequestClose | null): Task {
    if (!close || !this.ownsPullRequest(close.url)) {
      return this;
    }

    const last =
      !this.keepsUnsettledPullRequestBeside(close.url) &&
      this.closesAfter(close).every(({ told }) => told);

    return this.withRouted(close, (each) => last && !each.open);
  }

  private movedOnClose(close: PullRequestClose | null): Task {
    return close ? this.withRouted(close, (each) => !each.open) : this;
  }

  private withRouted(
    close: PullRequestClose,
    too: (each: OwnedPullRequest) => boolean,
  ): Task {
    return this.with({
      ownedPullRequests: this.ownedPullRequests.map((each) => {
        if (each.url.equals(close.url)) {
          return each.routedClose(close);
        }

        return too(each)
          ? each.routedClose({ merged: each.merged, at: each.closedAt })
          : each;
      }),
      pullRequestsHeldMove: null,
    });
  }

  pullRequestReopened(url: PullRequestUrl, stateAt: Date | null): Task {
    const owned = this.ownedPullRequests.find((each) => each.url.equals(url));
    const changed = owned?.reopened(stateAt);

    if (!owned || !changed || changed === owned) {
      return this;
    }

    // The close it followed is still to come: the task keeps the time to know that close by.
    if (!owned.settled) {
      return this.withOwned(changed);
    }

    const reopened = changed.settled
      ? this.withOwned(changed)
      : this.withOwned(changed).with({ pullRequestsHeldMove: null });
    reopened.record(
      new TaskPullRequestReopened(this.id, this.workspaceId, url),
    );

    return reopened;
  }

  private withOwned(changed: OwnedPullRequest): Task {
    return this.with({
      ownedPullRequests: this.ownedPullRequests.map((each) =>
        each.url.equals(changed.url) ? changed : each,
      ),
    });
  }

  pullRequestIn(repository: Repository): PullRequestUrl | null {
    const inRepository = this.ownedPullRequests.filter(
      (each) => each.url.repository?.equals(repository) ?? false,
    );

    const newestFirst = [...inRepository].reverse();

    return (
      (
        newestFirst.find((each) => each.open) ??
        newestFirst.find((each) => each.merged)
      )?.url ?? null
    );
  }

  /** The pull request a push to the task's branch in the repository adds to. */
  openPullRequestIn(repository: Repository): PullRequestUrl | null {
    return (
      lastOf(
        this.openPullRequests.filter(
          (each) => each.repository?.equals(repository) ?? false,
        ),
      ) ?? null
    );
  }

  get abandonedPullRequests(): readonly PullRequestUrl[] {
    return this.ownedPullRequests
      .filter((each) => {
        const repository = each.url.repository;

        return repository
          ? this.pullRequestIn(repository) === null
          : !each.open && !each.merged;
      })
      .map((each) => each.url);
  }

  pullRequestStep(repository: Repository): PullRequestStep {
    if (this.reviewing) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} reviews a pull request. It cannot open or edit one.`,
      );
    }

    const pullRequest = this.pullRequestIn(repository);

    return pullRequest ? { kind: 'edit', pullRequest } : { kind: 'open' };
  }

  get reviewing(): boolean {
    return this.reviewedPullRequest !== null;
  }

  get fromOutside(): boolean {
    return this.reviewedPullRequest?.fromOutside ?? false;
  }

  get reviewedHead(): ReviewedHead | null {
    return this.reviewedPullRequest?.reviewedHead ?? null;
  }

  assertNothingNewSince(after: number, person: UserId): void {
    const news = this.notes.some(
      (note) =>
        note.position.value > after &&
        !(note.voice.author?.equals(person) ?? false),
    );

    if (news) {
      throw new ConversationMovedOnError();
    }
  }

  /** The sender of a late message did not see the run that it would stop. */
  assertStopsNothing(holds: boolean): void {
    if (holds && this.running) {
      throw new ConversationMovedOnError();
    }
  }

  assertStillAt(stationId: StationId): void {
    if (!this.stationId.equals(stationId)) {
      throw new ConversationMovedOnError();
    }
  }

  sendDraft(generation: DraftGeneration | null): Task {
    if (generation === null) {
      return this;
    }

    if (!generation.equals(this.draftGeneration)) {
      throw new DraftAlreadySentError(this.id.value);
    }

    const sent = this.with({ draftGeneration: generation.next() });

    sent.record(new TaskDraftSent(this.id, this.workspaceId, generation));

    return sent;
  }

  get marks(): readonly Mark[] {
    return this.heldMarks.map((each) => each.mark);
  }

  marksWithProposal(chatMarks: readonly Mark[]): readonly Mark[] {
    return this.proposedIn?.kind === 'chat'
      ? [...chatMarks, ...this.marks]
      : this.marks;
  }

  holdsMark(mark: Mark): HeldMark | null {
    return this.heldMarks.find((each) => each.is(mark)) ?? null;
  }

  markedBy(mark: Mark, at: Date): Task {
    if (this.holdsMark(mark)) {
      return this;
    }

    const marked = this.with({
      marks: [...this.heldMarks, HeldMark.of(mark, at)],
    });
    marked.record(new TaskMarked(this.id, this.workspaceId, mark));

    return marked;
  }

  reclaimReviewMark(at: Date): Task {
    return this.reviewedPullRequest
      ? this.markedBy(Mark.review(this.reviewedPullRequest.url), at)
      : this;
  }

  releaseMark(mark: Mark): Task {
    if (!this.holdsMark(mark)) {
      return this;
    }

    const released = this.with({
      marks: this.heldMarks.filter((each) => !each.is(mark)),
    });

    released.record(new TaskMarkReleased(this.id, this.workspaceId, mark));

    return released;
  }

  get running(): boolean {
    return this.currentRunId !== null;
  }

  hasCurrentRun(runId: RunId): boolean {
    return this.currentRunId?.equals(runId) ?? false;
  }

  get awaitingReview(): boolean {
    return this.trail.awaitsAPerson;
  }

  get working(): boolean {
    return worksOn(this.running, this.trail.notes);
  }

  takesUp(runId: RunId): boolean {
    return takesUpRun({
      holdsRun: this.hasCurrentRun(runId),
      awaitsAPerson: this.awaitingReview,
    });
  }

  get idle(): boolean {
    return !this.running && !this.awaitingReview && !this.finished;
  }

  get finished(): boolean {
    return this.finishedAt !== null;
  }

  completedOn(line: LineMap): boolean {
    return line.completed.id.equals(this.stationId);
  }

  get reopensOnMention(): boolean {
    return this.finished;
  }

  get keepsNoLiveWorkingCopy(): boolean {
    return this.finished;
  }

  get workingCopyRelease(): WorkingCopyRelease {
    return this.finishedAt
      ? WorkingCopyRelease.since(this.finishedAt)
      : WorkingCopyRelease.held();
  }

  // Whether an agent is to look what it left behind. A review changes nothing, and neither does work that was not merged.
  // One that waits at the end of its line for a merge to move it on is not completed until then.
  callsForALookBack(line: LineMap | null): boolean {
    return (
      this.finished &&
      !this.isProposedFromOutside &&
      this.ownedPullRequests.some((each) => each.knownMerged) &&
      !(line && this.awaitsMoveOnMerge(line))
    );
  }

  // Text from outside led its agent to propose it, and nobody handed it to an agent since.
  private get isProposedFromOutside(): boolean {
    return this.followerOnlyAnswers && !this.isFollowedForLine;
  }

  // Its end wakes no agent. The default agent of the line runs only for what a task asks. And where text from outside led to the
  // task, that run would not be kept to answering.
  get endsQuietly(): boolean {
    return this.followerOnlyAnswers || this.isFollowedForLine;
  }

  // An agent that gets it counts what nobody recorded as text from outside.
  private get canBeLedFromOutside(): boolean {
    return this.isLedFromOutside !== false;
  }

  // Whether its run can have read text from outside: what led to the task, or what was noted on it since.
  get tellsTextFromOutside(): boolean {
    return (
      this.canBeLedFromOutside || this.notes.some((note) => note.isFromOutside)
    );
  }

  // Its ending said nothing of such a merge. A merge that completed it came before.
  get mergedAfterItEnded(): boolean {
    const { finishedAt } = this;

    return this.ownedPullRequests.some(
      ({ knownMerged, lastClose }) =>
        knownMerged &&
        finishedAt !== null &&
        isAfter(lastClose?.at ?? null, finishedAt),
    );
  }

  get awaitsAMerge(): boolean {
    return this.ownedPullRequests.some((each) => !each.settled);
  }

  // Also while a merge is recorded, and what the line does about it is still to come. Nothing moves it on from Completed.
  private awaitsMoveOnMerge(line: LineMap): boolean {
    if (line.completed.id.equals(this.stationId)) {
      return false;
    }

    const to = line.reactionTo(closeHappening(true), this.stationId)?.to;

    return (
      to !== undefined &&
      !to.equals(this.stationId) &&
      this.ownedPullRequests.some(
        (each) =>
          !each.settled || (each.knownMerged && each.lastClose?.told === false),
      )
    );
  }

  get isSetup(): boolean {
    return this.notes.some((note) => note.form === 'setup');
  }

  get setupOpen(): boolean {
    return openSetupList(this.notes) !== null;
  }

  get hasUnreadAsk(): boolean {
    return anyUnread(this.notes);
  }

  notedByStation(newNote: NewNote): Task {
    if (!newNote.voice.isStation) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} got a note that is not in the voice of a station.`,
      );
    }

    return this.addMessage(newNote);
  }

  private addMessage(newNote: NewNote): Task {
    return this.holdsAside(newNote.voice)
      ? this.heldAside(newNote)
      : this.noted(newNote, 'message');
  }

  holdsOnMessage(
    by: RunId | null,
    voice: Voice,
    at: StationId | null,
    line: LineMap,
  ): boolean {
    return (
      voice.isPerson &&
      voice.author !== null &&
      MessageEffect.holds(this.messagedOn(line), this.addressOf(by, at))
    );
  }

  private messagedOn(line: LineMap | null): MessagedTask {
    const pending = this.pendingConversation;

    return {
      running: this.running,
      finished: this.finished,
      ...MessageEffect.stationOn(line, this.stationId),
      hold: this.openHold,
      pending: pending && { assignee: this.assignee, ask: this.openAsk },
    };
  }

  private addressOf(by: RunId | null, at: StationId | null): MessageAddress {
    if (by === null && at === null) {
      return MessageEffect.toTask(this.messagedOn(null));
    }

    return MessageEffect.addressTo(
      { current: by !== null && this.hasCurrentRun(by), stationId: at },
      this.stationId,
    );
  }

  private awaitingAt(
    by: RunId | null,
    at: StationId | null,
  ): Conversation | null {
    return MessageEffect.answers(this.running, this.addressOf(by, at))
      ? this.pendingConversation
      : null;
  }

  heldOnMessage(
    by: RunId | null,
    start: Omit<HoldStart, 'by'>,
    newNote: NewNote,
    at: StationId | null,
    sender: ConversationViewer,
  ): Task {
    this.assertSends(sender, newNote.voice);

    const outcome = MessageEffect.outcome(
      this.messagedOn(start.line),
      this.addressOf(by, at),
      sender,
    );

    if (outcome === 'not-on-team') {
      throw new NotOnTheTeamAskedError(this.id.value, 'hold');
    }

    if (outcome !== 'holds') {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is not put on hold by a message here.`,
      );
    }

    return this.hold({ ...start, by: sender.person }).addMessage(newNote);
  }

  // Sent back is the run whose work a message that names no run sends back. The task cannot tell, as a run may leave it without a note.
  receiveMessage(
    by: RunId | null,
    newNote: NewNote,
    at: StationId | null,
    sender: ConversationViewer,
    sentBack: RunId | null = null,
  ): Task {
    this.assertSends(sender, newNote.voice);

    const awaiting = this.awaitingAt(by, at);
    const outcome = MessageEffect.outcome(
      this.messagedOn(newNote.line),
      this.addressOf(by, at),
      sender,
    );

    if (outcome === 'moved-on') {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has moved on from that station.`,
      );
    }

    if (awaiting && (outcome === 'answer' || outcome === 'awaits-another')) {
      return this.answerAs(sender, awaiting.from, newNote);
    }

    if (outcome === 'not-on-team') {
      throw new NotOnTheTeamAskedError(this.id.value, 'hold');
    }

    if (outcome === 'holds') {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is put on hold by a message here.`,
      );
    }

    if (outcome === 'awaits-decision' && this.currentRunId) {
      throw new RunAwaitsDecisionError(this.id.value, this.currentRunId.value);
    }

    const withMessage = this.addMessage(newNote);

    if (!this.running && !this.onHold) {
      withMessage.record(
        new TaskActedOn(
          this.id,
          this.workspaceId,
          this.stationId,
          'sent-back',
          sender.person,
          by ?? sentBack,
          newNote.at,
          null,
          this.noteAddedBy(withMessage),
        ),
      );
    }

    return withMessage;
  }

  reopenableOn(line: LineMap): boolean {
    return MessageEffect.reopens(this.messagedOn(line), TO_THE_TASK);
  }

  reopensAt(line: LineMap, happening: Happening): StationId {
    const rule = line.reactionTo(happening, this.stationId);

    return (rule && line.stationAt(rule.to)?.id) ?? this.stationId;
  }

  reopen(
    line: LineMap,
    happening: Happening,
    rank: TaskRank,
    newNote: NewNote,
  ): Task {
    const to = this.reopensAt(line, happening);

    if (!this.reopenableOn(line)) {
      throw new TaskNotReopenableError(this.id.value);
    }

    const sender = newNote.voice.isPerson ? newNote.voice.author : null;

    if (!sender) {
      throw new ReopenedByNobodyError(this.id.value);
    }

    if (!newNote.anchor) {
      throw new NothingSaidError(this.id.value);
    }

    const said = { ...newNote, line };
    const reopened = this.stationId.equals(to)
      ? this.addMessage(said)
      : this.react(line, to, rank, said, byAPerson(sender));

    reopened.record(
      new TaskActedOn(
        this.id,
        this.workspaceId,
        this.stationId,
        'sent-back',
        sender,
        this.lastRun,
        newNote.at,
        null,
        this.noteAddedBy(reopened),
      ),
    );

    return reopened;
  }

  reactTo(
    outcome: Outcome,
    on: {
      readonly at: Date;
      readonly voice: Voice;
      // Whether anybody can have written what happened.
      readonly fromOutside: boolean;
      readonly attachments: readonly Attachment[];
      readonly ranksAtDestination: readonly TaskRank[];
      readonly members: TeamMembers;
      // Known where a person may have answered.
      readonly actors?: TeamActors | null;
    },
  ): Task | null {
    if (outcome.kind === 'nothing') {
      return null;
    }

    const newNote: NewNote = {
      line: outcome.line,
      body: outcome.body,
      at: on.at,
      voice: on.voice,
      anchor: outcome.anchor,
      attachments: on.attachments,
      fromOutside: on.fromOutside,
    };

    switch (outcome.kind) {
      case 'stays':
        return this.addMessage(newNote).routedClose(outcome.closed);
      case 'asks':
        return (
          this.running || this.onHold || this.awaitingReview
            ? this.addMessage(newNote)
            : this.askedAbout(newNote, null)
        ).routedClose(outcome.closed);
      case 'held':
        return this.holdMoveUntilPullRequestsClose(
          DeferredMove.moveTo(outcome.to.id, outcome.why, outcome.happening),
          outcome.closed,
          newNote,
        );
      case 'deferredMove':
        return this.deferMove(outcome.line, outcome.to.id, newNote, {
          why: outcome.why,
          happening: outcome.happening,
        }).movedOnClose(outcome.closed);
      case 'answers': {
        const aside = outcome.aside
          ? this.addMessage({
              ...newNote,
              body: outcome.aside.body,
              anchor: outcome.aside.anchor,
            })
          : this;

        // A happening answers only a question: a tool approval or a connection waits for a person.
        if (aside.holdsAside(on.voice) || !aside.waitsOnAQuestion) {
          return outcome.aside ? aside : aside.addMessage(newNote);
        }

        return aside
          .answer(outcome.to, newNote)
          .claimedOnAnswer(on.voice.author, on.members, on.actors ?? null);
      }
      case 'moves': {
        const moved = this.react(
          outcome.line,
          outcome.to.id,
          Placement.entering('reacted', on.ranksAtDestination),
          newNote,
          byTheLine(outcome.why, outcome.happening),
        ).movedOnClose(outcome.closed);

        return outcome.asks
          ? moved.askedAfterMove(outcome.line, {
              ...newNote,
              body: outcome.asks,
            })
          : moved;
      }
    }
  }

  private askedAfterMove(line: LineMap, newNote: NewNote): Task {
    return this.needsNobodyAfterMoveOn(line)
      ? this
      : this.askedAbout(newNote, null);
  }

  private needsNobodyAfterMoveOn(line: LineMap): boolean {
    return this.wantsRun(line) || this.finished || this.awaitingReview;
  }

  get decisionPending(): boolean {
    const asked = this.pendingAsk;

    return asked !== null && !ConversationAudience.answeredByMessage(asked);
  }

  // An ask that has its answer stays open until the conversation closes, but is pending no more.
  get pendingAsk(): TaskNote | null {
    return this.awaitingReview ? this.openAsk : null;
  }

  closeConversation(newNote: NewNote): Task {
    if (!this.trail.open) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has no open conversation to close.`,
      );
    }

    return this.noted(newNote, 'passed');
  }

  private resolveAt(from: NotePosition, newNote: NewNote): Task {
    this.assertDrivenBy(newNote.voice, 'resolve it');

    if (!this.isWaitingAt(from)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is not waiting on anyone at that note.`,
      );
    }

    return this.stopped(newNote.at)
      .closeConversation({ ...newNote, form: 'resolved' })
      .acknowledgeNotesAt(newNote.at);
  }

  private reopenAt(from: NotePosition, newNote: NewNote): Task {
    this.assertDrivenBy(newNote.voice, 'reopen it');

    const last = this.trail.lastClosed;
    const closing = last?.to ? last.to.noteIn(this.notes) : undefined;

    if (
      !reopenable(
        from,
        last,
        closing
          ? { form: closing.form, byAPerson: closing.voice.isPerson }
          : null,
      )
    ) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has no conversation resolved by a person at that note.`,
      );
    }

    const reopened = this.with(this.appendNote(newNote, 'reopened'));
    reopened.record(
      new TaskConversationReopened(this.id, this.workspaceId, newNote.at),
    );

    return reopened;
  }

  passedOn(
    by: RunId,
    line: LineMap,
    to: StationId,
    rank: TaskRank,
    newNote: NewNote,
  ): Task {
    this.assertNoOtherRun(by, 'pass it on');

    const into = Task.stationOn(line, to);

    if (line.passDenial(this.stationId, into) !== null) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} cannot pass to station ${into.name.value}.`,
      );
    }

    const passed = this.relocated(line, into.id, rank, newNote, null, BY_A_RUN);

    passed.record(
      new TaskPassed(
        this.id,
        this.workspaceId,
        by,
        this.stationId,
        into.id,
        newNote.at,
      ),
    );

    return passed;
  }

  finishHere(by: RunId, line: LineMap, newNote: NewNote): Task {
    this.assertNotOnHold('finish it here');
    this.assertNoOtherRun(by, 'finish it');

    if (!line.endsAt(this.stationId)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is not at the end of its line. It cannot finish here.`,
      );
    }

    const finished = this.with({
      currentRunId: null,
      ...this.appendNote(newNote, 'passed'),
      finishedAt: newNote.at,
      revision: this.revision.next(),
    }).acknowledgeNotesAt(newNote.at);

    finished.record(
      new TaskFinished(
        finished.id,
        finished.workspaceId,
        finished.stationId,
        newNote.at,
      ),
    );
    finished.reportEnding('completed', newNote.at);

    return finished;
  }

  // The chat that proposed the task hears how it ended. A task from anywhere else has nobody to tell.
  private reportEnding(
    state: TaskEndingState,
    at: Date,
    more: {
      readonly reason?: TaskNoteBody;
      readonly station?: StationName;
      readonly by?: UserId | null;
    } = {},
  ): void {
    if (this.proposedIn?.kind !== 'chat') {
      return;
    }

    this.record(
      new TaskEndingReported(
        this.id,
        this.workspaceId,
        this.proposedIn.chatId,
        TaskEnding.of({
          task: this.id,
          title: this.title,
          state,
          pullRequests: this.pullRequests,
          reason: more.reason?.value ?? null,
          station: more.station ?? null,
          by: more.by ?? null,
          fromOutside:
            this.followerOnlyAnswers ||
            (this.follower === null && this.isLedFromOutside === true),
        }),
        at,
      ),
    );
  }

  assignRun(runId: RunId, line: LineMap): Task {
    if (this.currentRunId) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} already has a run in progress.`,
      );
    }

    if (!this.wantsRun(line)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is waiting on a person, finished or at a station where nothing runs.`,
      );
    }

    const hold = this.openHold;
    const assigned = this.with({
      currentRunId: runId,
      runNotStarted: null,
      ...(hold ? { holds: this.replacedHold(hold.withTurn(runId)) } : {}),
    });

    assigned.record(new TaskRunAssigned(this.id, this.workspaceId, runId));

    return assigned;
  }

  notStartedOn(line: LineMap): Task {
    const harness = line.stationAt(this.stationId)?.harness;

    if (!harness) {
      return this.withoutAgentOn(line);
    }

    const waiting = this.with({
      runNotStarted: RunNotStarted.at(this.stationId, harness),
    });

    waiting.record(
      new TaskRunNotStarted(this.id, this.workspaceId, this.stationId),
    );

    return waiting;
  }

  withoutAgentOn(line: LineMap): Task {
    if (!this.runNotStarted || line.stationAt(this.stationId)?.harness) {
      return this;
    }

    const dropped = this.with({ runNotStarted: null });

    dropped.record(
      new TaskRunStartDropped(this.id, this.workspaceId, this.stationId),
    );

    return dropped;
  }

  get runNotStartedHere(): RunNotStarted | null {
    const failed = this.runNotStarted;

    return failed &&
      !this.running &&
      !this.finished &&
      failed.stationId.equals(this.stationId)
      ? failed
      : null;
  }

  wantsRun(line: LineMap): boolean {
    const hold = this.openHold;

    return (
      this.idle &&
      !this.blocked &&
      Boolean(line.stationAt(this.stationId)?.harness) &&
      (hold === null || this.hasMessageToDrive(hold))
    );
  }

  get openHold(): Hold | null {
    return this.holds.find((each) => each.open) ?? null;
  }

  get onHold(): boolean {
    return this.openHold !== null;
  }

  drivenByAPerson(runId: RunId): boolean {
    return this.holds.some((each) => each.countsTurn(runId));
  }

  driverOf(runId: RunId): RunDriver {
    return this.drivenByAPerson(runId) ? 'person' : 'line';
  }

  private hold(input: HoldStart): Task {
    const open = this.openHold;

    if (open) {
      throw new TaskOnHoldError(this.id, open.by);
    }

    if (this.finished) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has finished. It cannot be put on hold.`,
      );
    }

    const station = Task.stationOn(input.line, this.stationId);

    if (!station.harness) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is at ${station.name.value}, where no agent works. It cannot be put on hold there.`,
      );
    }

    return this.putOnHold({
      started: Hold.start({
        id: input.id,
        by: input.by,
        stationId: this.stationId,
        from: this.lastLineRun(input.currentRunStarted),
        at: input.at,
      }),
      line: input.line,
      members: input.members,
      body: TaskNoteBody.putOnHold(
        station.name,
        input.line.resumeOptionsAt(this.stationId),
      ),
      at: input.at,
    });
  }

  // A person has it put on hold without a message, so nothing runs until somebody on the team writes.
  holdFor(start: HoldStart, team: TeamStanding): Task {
    if (!team.takesTasks) {
      throw new NotOnTheTeamAskedError(this.id.value, 'have-held');
    }

    const ask = this.pendingAsk;

    if (ask && ConversationAudience.answeredByMessage(ask)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} waits for an answer already. It cannot be put on hold.`,
      );
    }

    return this.hold(start).with({ runNotStarted: null });
  }

  private putOnHold(input: {
    started: Hold;
    line: LineMap;
    members: TeamMembers;
    body: TaskNoteBody;
    at: Date;
  }): Task {
    const { started } = input;
    const held = this.deferredMove;
    const onHold = this.assign(started.by, input.members)
      .stopped(input.at)
      .noted(
        {
          line: input.line,
          body: input.body,
          at: input.at,
          voice: Voice.person(started.by),
          form: 'held',
        },
        'passed',
      )
      .with({
        holds: [...this.holds, held ? started.holdingMove(held) : started],
      });

    onHold.record(
      new TaskHeld(
        this.id,
        this.workspaceId,
        input.line.teamId,
        started.id,
        this.stationId,
        started.by,
        started.from,
        input.at,
      ),
    );

    return onHold;
  }

  resumeLine(input: {
    by: UserId;
    line: LineMap;
    next: HoldEnd;
    to: StationId | null;
    rank: TaskRank | null;
    verdict: HoldVerdict | null;
    summary: string | null;
    turnHeads: readonly TurnHeads[];
    at: Date;
    run?: RunId | null;
  }): Task {
    const hold = this.openHold;

    if (!hold) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is not on hold. There is nothing to resume.`,
      );
    }

    this.assertMayEnd(hold, input.by);

    if (this.working) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has a turn in progress. Wait for it to end, or stop it, before you resume the line.`,
      );
    }

    const into = this.resumeDestination(input.line, input.next, input.to);

    return this.backOnTheLine(
      hold,
      this.endedHold({
        ...input,
        hold,
        into,
        voice: input.run ? Voice.station(input.run) : Voice.person(input.by),
      }),
      {
        ...input,
        into,
        mover: input.run ? BY_A_RUN : byAPerson(input.by),
        by: hold.by,
      },
    ).toldChatItLeft(hold, input.line, input.at);
  }

  // As if the person had let it go. Nobody else could, so it would wait forever.
  releasedAsSuspended(
    person: UserId,
    input: { line: LineMap; rank: TaskRank | null; at: Date },
  ): Task {
    const hold = this.openHold;

    if (!hold?.endsWithAccessOf(person)) {
      return this;
    }

    const next = 'continue';
    const into = this.resumeDestination(input.line, next, null);
    const ending = this.endedHold({
      ...input,
      hold,
      next,
      into,
      summary: null,
      verdict: null,
      turnHeads: [],
      voice: Voice.world(),
    });
    const newNote = {
      ...ending.newNote,
      body: TaskNoteBody.released(ending.newNote.body),
    };

    return this.backOnTheLine(
      hold,
      { ...ending, newNote },
      { ...input, next, into, mover: byTheLine(), by: null },
    ).toldChatItLeft(hold, input.line, input.at, (station) =>
      TaskNoteBody.releasedFromChat(station),
    );
  }

  private backOnTheLine(
    hold: Hold,
    ending: { closed: Task; ended: Hold; newNote: NewNote },
    input: {
      line: LineMap;
      next: HoldEnd;
      into: Station | null;
      rank: TaskRank | null;
      mover: Mover;
      by: UserId | null;
    },
  ): Task {
    const resumed = input.into
      ? ending.closed.relocated(
          input.line,
          input.into.id,
          this.rankFor(input.rank),
          ending.newNote,
          null,
          input.next === 'continue'
            ? (this.moveKeptBy(hold)?.mover ?? byTheLine())
            : input.mover,
        )
      : ending.closed
          .withHeldNotesFor(hold)
          .continuedAfter(input.line, ending.newNote, this.moveKeptBy(hold));

    return this.recordedResume(
      resumed,
      ending.ended,
      input.next,
      input.line,
      input.by,
    );
  }

  private toldChatItLeft(
    ended: Hold,
    line: LineMap,
    at: Date,
    words: (station: Station) => TaskNoteBody = (station) =>
      TaskNoteBody.leftChat(station),
  ): Task {
    if (ended.chat) {
      this.record(
        new TaskNotedForChat(
          this.id,
          this.workspaceId,
          ended.chat,
          words(Task.stationOn(line, this.stationId)).value,
          false,
          false,
          at,
        ),
      );
    }

    return this;
  }

  private endedHold(input: {
    hold: Hold;
    line: LineMap;
    next: HoldEnd;
    into: Station | null;
    summary: string | null;
    verdict: HoldVerdict | null;
    turnHeads: readonly TurnHeads[];
    voice: Voice;
    at: Date;
  }): { closed: Task; ended: Hold; newNote: NewNote } {
    const here = Task.stationOn(input.line, this.stationId);
    const kept = this.moveKeptBy(input.hold);
    const held = kept ? (input.line.stationAt(kept.to) ?? null) : null;
    const ended = input.hold.ended({
      end: input.next,
      verdict: input.verdict,
      turnHeads: input.turnHeads,
      at: input.at,
    });
    const summary = (input.summary?.trim() ?? '') || null;
    const newNote: NewNote = {
      line: input.line,
      body: TaskNoteBody.resumed({
        at: here.name,
        into: input.into && {
          name: input.into.name,
          completed: input.into.isCompleted,
        },
        held: held?.name ?? null,
        changes: ended.toHeads.flatMap((to) => {
          const from = ended.fromHeads.find((each) => each.path === to.path);

          return from
            ? [{ path: to.path, from: from.commit, to: to.commit }]
            : [];
        }),
        summary,
      }),
      at: input.at,
      voice: input.voice,
      form: 'resumed',
      resumption: Resumption.to({ here, into: input.into, summary }),
    };
    const closed = this.withHeldNoteAcknowledged(input.at)
      .stopped(input.at)
      .with({ holds: this.replacedHold(ended) });

    return { closed, ended, newNote };
  }

  private recordedResume(
    resumed: Task,
    ended: Hold,
    next: HoldEnd,
    line: LineMap,
    by: UserId | null = ended.by,
  ): Task {
    const at = ended.endedAt ?? ended.startedAt;

    if (ended.verdict === 'not-right' && ended.from) {
      resumed.record(
        new TaskActedOn(
          this.id,
          this.workspaceId,
          this.stationId,
          'held-as-wrong',
          ended.by,
          ended.from,
          ended.startedAt,
        ),
      );
    }

    resumed.record(
      new LineResumed(
        this.id,
        this.workspaceId,
        line.teamId,
        ended.id,
        this.stationId,
        by,
        ended.from,
        ended.verdict,
        next,
        ended.turns,
        ended.fromHeads,
        ended.toHeads,
        ended.startedAt,
        at,
      ),
    );

    return resumed;
  }

  resumeDestination(
    line: LineMap,
    next: HoldEnd,
    to: StationId | null,
  ): Station | null {
    if (next === 'continue') {
      const held = this.moveKeptBy(this.openHold)?.to;

      return held && line.completed.id.equals(held) ? line.completed : null;
    }

    if (next === 'finish') {
      return line.completed;
    }

    if (!to) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} needs a station to move on to.`,
      );
    }

    const into = Task.stationOn(line, to);

    if (line.passDenial(this.stationId, into) !== null) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} cannot move on to station ${into.name.value}.`,
      );
    }

    return into;
  }

  private rankFor(rank: TaskRank | null): TaskRank {
    if (!rank) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} needs a place at the station it moves to.`,
      );
    }

    return rank;
  }

  private continuedAfter(
    line: LineMap,
    newNote: NewNote,
    held: DeferredMove | null,
  ): Task {
    const continued = this.noted(newNote, 'passed');
    const to = held ? line.stationAt(held.to) : undefined;

    return held && to && !to.id.equals(this.stationId)
      ? continued.noted(
          {
            line,
            body: TaskNoteBody.movesAfterHold(
              to.name,
              held.lapsesWithOpenPullRequest,
            ),
            at: newNote.at,
            voice: Voice.world(),
          },
          'message',
          held,
        )
      : continued;
  }

  private get heldAt(): NotePosition | null {
    return (
      [...this.notes].reverse().find((note) => note.form === 'held')
        ?.position ?? null
    );
  }

  private withHeldNoteAcknowledged(at: Date): Task {
    const putOnHold = this.heldAt;

    return this.with({
      notes: this.notes.map((note) =>
        putOnHold && note.position.equals(putOnHold)
          ? note.acknowledge(at)
          : note,
      ),
    });
  }

  private heldAsideBy(hold: Hold, note: TaskNote): boolean {
    const putOnHold = this.heldAt;

    return (
      putOnHold !== null &&
      note.position.value > putOnHold.value &&
      note.isNewsToTheAgent &&
      !hold.takesTurnsFrom(note.voice)
    );
  }

  private withHeldNotesFor(hold: Hold): Task {
    return this.with({
      notes: this.notes.map((note) =>
        this.heldAsideBy(hold, note) ? note.heldForTheAgent() : note,
      ),
    });
  }

  private asks(person: UserId): boolean {
    return ConversationAudience.asks(this.openAsk, person);
  }

  private answersItsOwnAsk(from: NotePosition, voice: Voice): boolean {
    return (
      voice.isPerson &&
      voice.author !== null &&
      this.isWaitingAt(from) &&
      this.asks(voice.author)
    );
  }

  private holdsAside(voice: Voice): boolean {
    const hold = this.openHold;

    return hold !== null && !hold.takesTurnsFrom(voice);
  }

  private hasMessageToDrive(hold: Hold): boolean {
    const putOnHold = this.heldAt;

    return this.unacknowledged.some(
      (note) =>
        note.tellsInWords &&
        hold.takesTurnsFrom(note.voice) &&
        !(putOnHold && note.position.isAtOrBefore(putOnHold)),
    );
  }

  private lastLineRun(currentRunStarted: boolean): RunId | null {
    const putOnHold = this.notes.filter((note) => note.form === 'held');
    const newest = [...this.notes].reverse();
    const elsewhere = newest.findIndex(
      (note) => !note.stationId.equals(this.stationId),
    );
    const visit = elsewhere === -1 ? newest : newest.slice(0, elsewhere);
    const ranHere = visit.map((note) =>
      note.form === 'held'
        ? (this.holds[putOnHold.indexOf(note)]?.from ?? null)
        : note.voice.run,
    );
    const current = currentRunStarted ? this.currentRunId : null;
    const last = [current, ...ranHere].find(
      (each): each is RunId => each !== null && !this.drivenByAPerson(each),
    );

    return last && !this.labelledByAHold(last) ? last : null;
  }

  private labelledByAHold(runId: RunId): boolean {
    return this.holds.some(
      (each) =>
        !each.open &&
        each.verdict === 'not-right' &&
        (each.from?.equals(runId) ?? false),
    );
  }

  private replacedHold(changed: Hold): readonly Hold[] {
    return this.holds.map((each) => (each.equals(changed) ? changed : each));
  }

  private heldAside(newNote: NewNote): Task {
    const noted = this.noted(newNote, 'message', null);
    const added = NotePosition.lastIn(noted.notes);
    const aside = added
      ? noted.with({
          notes: noted.notes.map((note) =>
            note.position.equals(added) ? note.acknowledge(newNote.at) : note,
          ),
        })
      : noted;
    const chat = this.openHold?.chat ?? null;

    if (chat) {
      aside.record(
        new TaskNotedForChat(
          this.id,
          this.workspaceId,
          chat,
          newNote.body.value,
          true,
          canBeWrittenByAnybody(newNote),
          newNote.at,
        ),
      );
    }

    return aside;
  }

  private assertDrivenBy(voice: Voice, doing: string): void {
    if (this.holdsAside(voice)) {
      throw new InvalidTaskTransitionError(
        this.openHold?.takesTurns
          ? `Task ${this.id.value} is on hold. Only a person can ${doing} until the line resumes.`
          : `Task ${this.id.value} is on hold for an agent chat. Nobody can ${doing} until the line resumes.`,
      );
    }
  }

  private assertMayEnd(hold: Hold, person: UserId): void {
    if (!hold.endableBy(person)) {
      throw new HeldForAgentChatError(this.id, hold.by);
    }
  }

  private assertNotOnHold(doing: string): void {
    if (this.onHold) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is on hold. Resume the line before you ${doing}.`,
      );
    }
  }

  dropUnstartedRun(runId: RunId): Task {
    return this.hasCurrentRun(runId) ? this.endedRun(runId) : this;
  }

  leaveRun(runId: RunId, at: Date): Task {
    return this.hasCurrentRun(runId)
      ? this.endedRun(runId).acknowledgeNotesAt(at)
      : this;
  }

  private endedRun(runId: RunId): Task {
    const ended = this.with({ currentRunId: null });

    ended.record(new TaskRunEnded(this.id, this.workspaceId, runId));

    return ended;
  }

  private acknowledgeNotesAt(at: Date): Task {
    const last = NotePosition.lastIn(this.notes);

    return last ? this.acknowledgedUpTo(last, at) : this;
  }

  recordSession(
    by: RunId,
    session: HarnessSession,
    claimedBy: RunnerId | null,
  ): Task {
    if (
      !this.hasCurrentRun(by) ||
      (this.session?.equals(session) &&
        (claimedBy === null
          ? this.claimedBy === null
          : (this.claimedBy?.equals(claimedBy) ?? false)))
    ) {
      return this;
    }

    const kept = this.with({ session, claimedBy });

    kept.record(new TaskSessionKept(this.id, this.workspaceId, by));

    return kept;
  }

  resume(): Resume {
    return Resume.of({
      session: this.session,
    });
  }

  private get lastRun(): RunId | null {
    const byRuns = this.notes
      .map((note) => note.voice.run)
      .filter(
        (each): each is RunId => each !== null && !this.drivenByAPerson(each),
      );
    const current =
      this.currentRunId && !this.drivenByAPerson(this.currentRunId)
        ? this.currentRunId
        : null;

    return current ?? itemAt(byRuns, byRuns.length - 1) ?? null;
  }

  closesAConversationAt(position: NotePosition): boolean {
    return this.trail.closesAConversationAt(position);
  }

  private get trail(): Trail {
    return Trail.of(this.notes);
  }

  /** The note a run of this task left when it handed the task over, and where on the run's line it handed it. */
  handoverOf(run: RunId, line: LineMap | null): RunHandover | null {
    return handedOverBy(this.notes, run, line);
  }

  roundAt(
    stationId: StationId,
    orderedAt: Date,
    line: LineMap | null,
  ): StationRound | null {
    return stationRoundOf(this.notes, stationId, orderedAt, line);
  }

  get pendingConversation(): Conversation | null {
    return this.trail.pending;
  }

  get openConversation(): Conversation | null {
    return this.trail.open;
  }

  private isWaitingAt(from: NotePosition): boolean {
    return this.openConversation?.from.equals(from) ?? false;
  }

  get openAsk(): TaskNote | null {
    return openAskIn(this.notes);
  }

  wroteIn(person: UserId): boolean {
    return this.notes.some(
      (note) =>
        note.voice.isPerson &&
        [note.voice.author, ...note.voice.coAuthors].some(
          (each) => each?.equals(person) === true,
        ),
    );
  }

  conversationStandingOf(
    viewer: ConversationViewer,
  ): ConversationStanding | null {
    return ConversationAudience.standingOf(this.assignee, {
      person: viewer.person,
      takesTasks: viewer.team.takesTasks,
      wroteIn: this.wroteIn(viewer.person),
      asked: this.asks(viewer.person),
      actors: viewer.actors,
    });
  }

  conversantOf(viewer: ConversationViewer): Conversant {
    return {
      standing: this.conversationStandingOf(viewer),
      drives: this.drivenBy(viewer),
    };
  }

  private drivenBy(viewer: ConversationViewer): boolean {
    return this.openHold?.drivenBy(viewer) ?? false;
  }

  unreadFrom(from: NotePosition): boolean {
    return anyUnread(this.conversationAt(from));
  }

  read(from: NotePosition, at: Date, by: UserId): Task {
    const read = this.conversationAt(from);
    const notes = this.notes.map((note) =>
      read.some((each) => each.equals(note)) ? note.read(at, by) : note,
    );

    if (notes.every((note, index) => note === this.notes[index])) {
      return this;
    }

    const seen = this.with({ notes });

    seen.record(new TaskConversationRead(this.id, this.workspaceId, from));

    return seen;
  }

  /** Who answers has read what was asked, and nobody else needs to: all of the open conversation up to now. */
  private askedNotesRead(at: Date, by: UserId | null): Task {
    const open = this.trail.open;

    return open
      ? this.with({
          notes: this.notes.map((note) =>
            open.from.isAtOrBefore(note.position) ? note.read(at, by) : note,
          ),
        })
      : this;
  }

  private conversationAt(from: NotePosition): readonly TaskNote[] {
    const conversation = this.trail.within(from);

    if (!conversation) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has nothing put to a person at that note.`,
      );
    }

    return conversation;
  }

  get openReviewComments(): readonly OpenReviewComment[] {
    return this.notes.flatMap((note) =>
      note.open && note.anchor
        ? [{ at: note.position, anchor: note.anchor }]
        : [],
    );
  }

  briefedOn(line: LineMap): BriefedTask {
    const hold = this.openHold;

    return BriefedTask.of({
      stationId: this.stationId,
      title: this.title.value,
      description: this.description?.value ?? null,
      reviewing: this.reviewedHead?.repository ?? null,
      attachments: this.attachments,
      notes: this.notes
        .filter(
          (note) =>
            note.isForTheLine && (!hold || !this.heldAsideBy(hold, note)),
        )
        .map((note) => ({
          station: note.station?.value ?? null,
          body: this.tells(note, line).value,
          attachments: note.attachments,
        })),
      openReviewComments: this.openReviewComments.map((each) => ({
        at: each.at,
        place: each.anchor.place,
        body: each.anchor.body,
      })),
      reviewsAgain: this.reviewsAgain,
    });
  }

  private get reviewsAgain(): boolean {
    return (
      this.reviewedPullRequest !== null &&
      this.notes.some((note) => note.voice.run !== null)
    );
  }

  private reviewCommentAt(at: NotePosition): {
    reviewComment: ReviewComment;
    pullRequest: PullRequestUrl | null;
  } {
    const note = at.noteIn(this.notes);
    const reviewComment = note?.open ? note.reviewComment : null;

    if (!reviewComment) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has no review comment to reply to at that note.`,
      );
    }

    return {
      reviewComment,
      pullRequest: note?.reviewCommentPullRequest ?? null,
    };
  }

  reviewCommentToReplyFrom(
    by: RunId,
    stationId: StationId | null,
    at: NotePosition,
  ): ReviewCommentToReply {
    this.assertNoOtherRun(by, 'reply to a review comment on it');

    const commented = this.reviewCommentAt(at);
    const pullRequest =
      commented.pullRequest ?? this.reviewedPullRequest?.url ?? null;
    const repository = pullRequest?.repository ?? null;

    if (!pullRequest || !repository || !this.hasPullRequest(pullRequest)) {
      throw new NoRepositoryError();
    }

    if (!stationId || !this.stationId.equals(stationId)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has moved on from that station.`,
      );
    }

    return {
      pullRequest,
      repository,
      reviewComment: commented.reviewComment,
    };
  }

  recordReviewCommentReply(
    by: RunId,
    from: StationId | null,
    at: NotePosition,
    newNote: NewNote,
  ): Task {
    this.reviewCommentToReplyFrom(by, from, at);

    const replied = this.noted(newNote, 'message');

    return replied.with({
      notes: replied.notes.map((note) =>
        note.position.equals(at) ? note.answered(newNote.at) : note,
      ),
    });
  }

  get unacknowledged(): readonly TaskNote[] {
    return this.trail.unacknowledged;
  }

  /** What an agent hears of a note. A note that decided a request keeps the person's own words, which may not say how. */
  tells(note: TaskNote, line: LineMap | null): TaskNoteBody {
    const told = note.toldOn(line);
    const decision = note.form === 'decision' ? this.decisionOf(note) : null;

    if (decision) {
      return TaskNoteBody.decided(decision, told);
    }

    if (note.answeredBy) {
      return TaskNoteBody.answeredByAgent(note.answeredBy.name, told);
    }

    const corrected =
      note.form === 'correction' ? this.agentAnsweredUntil(note) : null;

    return corrected ? TaskNoteBody.corrects(corrected.name, told) : told;
  }

  private agentAnsweredUntil(note: TaskNote): SpeakingAgent | null {
    return (
      [...this.notes]
        .reverse()
        .find(
          (each) =>
            each.answeredBy !== null &&
            each.position.isAtOrBefore(note.position),
        )?.answeredBy ?? null
    );
  }

  private decisionOf(note: TaskNote): ApprovalDecision | null {
    const asked = [...this.notes]
      .reverse()
      .find(
        (each) => each.approval && each.position.isAtOrBefore(note.position),
      );
    const status = asked?.approval?.status ?? 'pending';

    return status === 'pending' ? null : status;
  }

  pendingFor(runId: RunId): readonly TaskNote[] {
    return this.hasCurrentRun(runId) ? this.unacknowledged : [];
  }

  get allAttachments(): readonly Attachment[] {
    return [
      ...this.attachments,
      ...this.notes.flatMap((note) => note.attachments),
    ];
  }

  attachmentsOf(ids: readonly AttachmentId[]): readonly Attachment[] {
    const distinct = ids.filter(
      (id, at) => ids.findIndex((each) => each.equals(id)) === at,
    );

    return distinct.map((id) => {
      const found = this.allAttachments.find((each) => each.id.equals(id));

      if (!found) {
        throw new InvalidAttachmentError(
          `${id.value} is not attached to task ${this.id.value}`,
        );
      }

      return found;
    });
  }

  acknowledgeUpTo(by: RunId, position: NotePosition, at: Date): Task {
    return this.hasCurrentRun(by) ? this.acknowledgedUpTo(position, at) : this;
  }

  private acknowledgedUpTo(position: NotePosition, at: Date): Task {
    const notes = this.notes.map((note) =>
      note.position.isAtOrBefore(position) ? note.acknowledge(at) : note,
    );

    if (notes.every((note, index) => note === this.notes[index])) {
      return this;
    }

    const acknowledged = this.with({ notes });

    acknowledged.record(
      new TaskNotesAcknowledged(this.id, this.workspaceId, position),
    );

    return acknowledged;
  }

  askedAbout(newNote: NewNote, by: RunId | null): Task {
    return this.asked(newNote, by, null, false);
  }

  askedBy(newNote: NewNote, run: RunId): Task {
    return this.asked(newNote, run, null, true);
  }

  putToAPerson(by: RunId, newNote: NewNote): Task {
    return this.asked(newNote, by, by, true);
  }

  awaitTurn(turn: {
    readonly turn: AwaitedTurn;
    readonly note: NewNote;
    readonly session: HarnessSession | null;
    readonly runner: RunnerId | null;
    readonly runAsked: boolean;
  }): Task {
    const runId = turn.turn.runId;

    if (this.awaitedTurn?.equals(turn.turn)) {
      return this;
    }

    this.assertNoOtherRun(runId, 'await its turn');

    if (!this.hasCurrentRun(runId)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} does not hold run ${runId.value}. It cannot await its turn.`,
      );
    }

    const recorded = turn.session
      ? this.recordSession(runId, turn.session, turn.runner)
      : this;
    const asked = recorded.awaitingReview
      ? recorded
      : recorded.asked(turn.note, runId, runId, turn.runAsked);

    const awaiting = asked.with({
      awaitedTurn: turn.turn,
      answeredTurnAt: null,
    });

    awaiting.record(
      new TaskTurnAwaited(
        this.id,
        this.workspaceId,
        turn.turn,
        handsOverOnWait(this.driverOf(runId)),
      ),
    );

    return awaiting;
  }

  get lastPersonNoteAt(): Date | null {
    return (
      [...this.notes].reverse().find((note) => note.voice.isPerson)?.at ?? null
    );
  }

  private asked(
    newNote: NewNote,
    by: RunId | null,
    waiting: RunId | null,
    runAsked: boolean,
  ): Task {
    this.assertNoOtherRun(by, 'put it to a person');

    if (this.awaitingReview) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is already waiting on a person.`,
      );
    }

    const noted = this.with({
      currentRunId: waiting,
      assignee: this.assignee ?? this.createdBy,
      ...this.appendNote(newNote, 'asked'),
    }).withWhyPeopleAnswer();

    const asked =
      waiting === null && this.running
        ? noted.acknowledgeNotesAt(newNote.at)
        : noted;

    asked.record(
      new TaskAsked(
        asked.id,
        asked.workspaceId,
        asked.stationId,
        asked.assignee,
        newNote.at,
        by,
        by ? this.driverOf(by) : 'line',
        runAsked,
        asked.agentGoesFirst,
      ),
    );

    return newNote.stopped
      ? asked.toldOfStop(newNote.at)
      : asked.askedAgentFirst(newNote.at).askedForView(newNote.at);
  }

  // Only where an agent would have it first otherwise.
  private withWhyPeopleAnswer(): Task {
    const ask = this.pendingAsk;
    const withheld =
      this.follower && !this.onHold && this.waitsOnAQuestion
        ? this.answersWithheld
        : null;
    const why = withheld && toldPeople(withheld, this.troubleAgain);

    return ask && why !== null
      ? this.with({
          notes: this.notes.map((note) =>
            note.equals(ask) ? note.withNotice(why) : note,
          ),
        })
      : this;
  }

  // The run ends while the task already waits. From now on only people answer it.
  runStoppedByAPerson(at: Date): Task {
    const ask = this.pendingAsk;
    const last = NotePosition.lastIn(this.notes);

    return ask && last
      ? this.with({
          notes: this.notes.map((note) =>
            note.equals(ask) ? note.runStopped(last) : note,
          ),
        })
          .leftToPeople(null, at, 'stopped')
          .toldOfStop(at)
      : this;
  }

  private toldOfStop(at: Date): Task {
    const ask = this.pendingAsk;

    if (this.follower && ask) {
      this.record(
        new TaskToldAgent(
          this.id,
          this.workspaceId,
          this.follower.id,
          'stopped',
          ask.position,
          at,
        ),
      );
    }

    return this;
  }

  private get agentGoesFirst(): boolean {
    return this.follower !== null && this.askDenied(this.follower.id) === null;
  }

  private askedAgentFirst(at: Date): Task {
    const ask = this.openAsk;

    if (!this.follower || !ask || !this.agentGoesFirst) {
      return this;
    }

    const firstResponder = FirstResponder.askedAt(this.follower, at);
    const turn = FirstTurn.of(this.follower.id, firstResponder.until);

    const asked = this.with({
      firstResponder,
      notes: this.notes.map((note) =>
        note.equals(ask) ? note.putTo(turn) : note,
      ),
    });

    asked.record(
      new TaskAskedAgent(
        this.id,
        this.workspaceId,
        this.follower.id,
        ask.position,
        at,
      ),
    );

    return asked;
  }

  private askedForView(at: Date): Task {
    const ask = this.pendingAsk;

    if (
      this.follower &&
      ask &&
      this.wantsViewOf(this.follower.id, ask.position)
    ) {
      this.record(
        new TaskViewWanted(
          this.id,
          this.workspaceId,
          this.follower.id,
          ask.position,
          at,
        ),
      );
    }

    return this;
  }

  // Whether people decide on that request now, and the default agent of the line has not said yet what it thinks of it.
  wantsViewOf(agent: AgentId, request: NotePosition): boolean {
    const ask = this.pendingAsk;

    return (
      this.isFollowedForLine &&
      this.follower?.id.equals(agent) === true &&
      !this.onHold &&
      ask !== null &&
      ask.position.equals(request) &&
      !ConversationAudience.asksAQuestion(ask) &&
      ask.stoppedAfter === null &&
      !this.notes.some((note) => note.viewOn?.equals(request) === true)
    );
  }

  // The agent says what it thinks of a request that people decide on. Too late it says nothing, as people would read it
  // under whatever the task asks by then. Other tools hear nothing of it: there it would stand without its request.
  viewedByAgent(newNote: NewNote, request: NotePosition): Task {
    const { agent } = newNote.voice;

    if (!agent || !this.wantsViewOf(agent.id, request)) {
      throw new InvalidTaskTransitionError(
        `Your view on that request of task ${this.id.value} is there already, or nobody decides on the request any more. Write nothing more on the task.`,
      );
    }

    return this.noted(
      { ...newNote, form: 'agent-talk', viewOn: request },
      'message',
    );
  }

  /** Whether this agent has that question now, before people do. */
  isWith(agent: AgentId, question: NotePosition): boolean {
    return (
      this.awaitingReview &&
      this.firstResponder?.is(agent) === true &&
      this.openAsk?.position.equals(question) === true
    );
  }

  private isFor(agent: AgentId, question: NotePosition): boolean {
    return this.isWith(agent, question) || this.wantsViewOf(agent, question);
  }

  // It may still wait for its turn to say something about what `before` asked.
  private tellAgentWithoutQuestion(before: Task, isDeleted = false): void {
    const agent = (before.firstResponder?.agent ?? before.follower)?.id;
    const question = agent && before.openAsk?.position;

    if (
      question &&
      before.isFor(agent, question) &&
      (isDeleted || !this.isFor(agent, question))
    ) {
      this.record(
        new TaskQuestionOverForAgent(
          this.id,
          this.workspaceId,
          agent,
          question,
        ),
      );
    }
  }

  // A person ended the question that `before` still had with its agent.
  private questionTakenFrom(before: Task, at: Date): Task {
    const ask = before.openAsk;

    if (ask) {
      this.record(new TaskQuestionTaken(this.id, this.workspaceId, ask.at, at));
    }

    return this;
  }

  // Null leaves whatever it asks now to people. A position leaves only that question.
  // Once its time is over the agent was too late, whatever else happened and whenever the timer runs.
  leftToPeople(
    question: NotePosition | null,
    at: Date,
    because: LeftBecause | null,
  ): Task {
    const ask = this.openAsk;

    if (
      !this.firstResponder ||
      !ask ||
      (question && !ask.position.equals(question))
    ) {
      return this;
    }

    const left = this.with({
      firstResponder: null,
      notes: this.notes.map((note) =>
        note.equals(ask) ? note.leftToPeople(at) : note,
      ),
    });

    left.record(
      new TaskAskLeftToPeople(
        this.id,
        this.workspaceId,
        this.firstResponder.agent.id,
        ask.position,
        at,
        ask.at,
        this.firstResponder.isOver(at) ? 'too-late' : because,
      ),
    );

    return left;
  }

  // A wake-up of that agent is over. Another one can have the question by now.
  leftBy(
    agent: AgentId,
    question: NotePosition,
    at: Date,
    because: LeftBecause | null,
  ): Task {
    return this.firstResponder?.is(agent)
      ? this.leftToPeople(question, at, because)
      : this;
  }

  // Its run failed, and the question is still open and with this agent. People don't wait longer for a second try. One that
  // was asked for already goes on, so that hearing of the failure again changes nothing.
  allowsSecondTry(
    agent: AgentId,
    question: NotePosition,
    now: Date,
    { isAlreadyRequested }: { readonly isAlreadyRequested: boolean },
  ): boolean {
    const { firstResponder } = this;

    return (
      firstResponder !== null &&
      firstResponder.is(agent) &&
      (this.openAsk?.position.equals(question) ?? false) &&
      (isAlreadyRequested || firstResponder.hasTimeForSecondTry(now))
    );
  }

  // Something new can take from the agent the question that it has.
  private leftWhereWithheld(at: Date, because: LeftBecause): Task {
    const { firstResponder } = this;

    return firstResponder &&
      !this.onHold &&
      this.askDenied(firstResponder.agent.id) !== null
      ? this.leftToPeople(null, at, because)
      : this;
  }

  // The default agent of its line looks after it, unless an agent does already.
  followedForLine(agent: SpeakingAgent): Task {
    return this.follower
      ? this
      : this.with({
          follower: agent,
          followerOnlyAnswers: this.canBeLedFromOutside,
          isFollowedForLine: true,
        });
  }

  // The agent that started or proposed it, or that somebody gave it to.
  get ownAgent(): SpeakingAgent | null {
    return this.isFollowedForLine ? null : this.follower;
  }

  // The agent that follows it is deleted. People get what it asks now, so that they don’t wait for two agents, one after
  // the other. The default agent of its line, if there is one, gets what it asks from now on.
  leftByDeletedAgent(next: SpeakingAgent | null, at: Date): Task {
    return this.leftToPeople(null, at, 'agent-gone').with({
      follower: next,
      followerOnlyAnswers:
        next !== null && (this.canBeLedFromOutside || this.followerOnlyAnswers),
      isFollowedForLine: next !== null,
    });
  }

  // A person asks an agent to take care of the questions of a task, also of the one it asks now.
  handedTo(agent: SpeakingAgent, at: Date): Task {
    const handed = this.followedBy(agent);

    return handed.awaitingReview && !handed.firstResponder?.is(agent.id)
      ? handed.askedAgentFirst(at)
      : handed;
  }

  // A person wants this agent on the task, so nothing limits it there any more.
  private followedBy(agent: SpeakingAgent): Task {
    return this.with({
      follower: agent,
      followerOnlyAnswers: false,
      isFollowedForLine: false,
    });
  }

  // The default agent of the line that takes it over on its own follows it already, and still nobody chose it.
  private takenBy(agent: SpeakingAgent): Task {
    return this.isFollowedForLine &&
      this.follower?.id.equals(agent.id) === true &&
      !this.wasTagged(agent)
      ? this
      : this.followedBy(agent);
  }

  // The question is still open, and this agent has not dealt with it. One that said something without having the question
  // any more passed it on, or was too late: people have its words. One whose time is over has said nothing yet.
  waitsForAgent(agent: AgentId, question: NotePosition): boolean {
    return (
      (this.pendingAsk?.position.equals(question) ?? false) &&
      ((this.firstResponder?.is(agent) ?? false) ||
        !this.notes.some(
          (note) =>
            note.voice.agent?.id.equals(agent) &&
            !note.position.isAtOrBefore(question),
        ))
    );
  }

  // An agent that takes a task over on its own has the open question only as long as the one before it had. People don't wait longer.
  // One whose own time for it is over cannot take it back, so people get it.
  private takenFrom(before: Task, agent: SpeakingAgent, at: Date): Task {
    const ask = this.pendingAsk;

    if (ask && AgentsAnswers.wanted(this.notes, ask, agent.id)) {
      return this.handedTo(agent, at);
    }

    const has = before.firstResponder;
    const first = ask?.askedFirst;
    const own = first?.is(agent.id) ? first.until : null;

    if (!has) {
      return this.takenBy(agent);
    }

    return has.isOver(at) || this.isLate(agent.id, at)
      ? this.leftToPeople(null, at, 'too-late').takenBy(agent)
      : this.takenBy(agent).with({
          firstResponder: has.followedBy(agent, own),
        });
  }

  answeredByAgent(newNote: NewNote): Task {
    this.assertAgentAnswers(newNote);

    const from = this.openConversation?.from;
    const ask = this.openAsk;
    const agent = newNote.voice.agent;

    if (!from || !ask || !agent) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} asks nothing now.`,
      );
    }

    const answered = this.answer(from, newNote).toldBy(this, newNote.at);

    answered.record(
      new TaskAnsweredByAgent(
        this.id,
        this.workspaceId,
        agent.id,
        ask.at,
        newNote.at,
      ),
    );

    return answered;
  }

  // What an agent just said, as the note after those of `before`.
  private toldBy(before: Task, at: Date): Task {
    this.record(
      new TaskAgentSpoke(
        this.id,
        this.workspaceId,
        NotePosition.nextIn(before.notes),
        at,
      ),
    );

    return this;
  }

  // The agent changes it because a person said so in a chat. The change happens in the name of that person, so the task says
  // that the agent did it for them. What a person stopped goes on only when a person says so on the task itself.
  changesOnRequest(
    change: RequestedChange,
    by: { readonly asker: string; readonly agent: SpeakingAgent },
    on: {
      readonly line: LineMap;
      readonly to: Station;
      readonly at: Date;
      // Somebody stopped its run, which has not ended yet.
      readonly isStopping: boolean;
    },
  ): Task {
    if (
      (change === 'move' || change === 'close') &&
      this.stationId.equals(on.to.id)
    ) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is at ${on.to.name.value} already.`,
      );
    }

    if (change === 'stop' && !this.currentRunId) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has no run in progress. There is nothing to stop.`,
      );
    }

    if (
      (change !== 'close' && this.pendingAsk?.stoppedAfter) ||
      (on.isStopping && change !== 'close' && change !== 'stop')
    ) {
      throw new InvalidTaskTransitionError(
        `A person stopped the run of task ${this.id.value}. Only a person can let it go on, on the task itself. You can close it when somebody asks you to.`,
      );
    }

    // Who asked for the stop first is on the task already.
    if (change === 'stop' && on.isStopping) {
      return this;
    }

    // Spotlight says it, not the agent, whose words answer the person who tagged it.
    return this.noted(
      {
        line: on.line,
        body: TaskNoteBody.askedOf(by.asker, by.agent.name, change, on.to.name),
        at: on.at,
        voice: Voice.world(),
        form: 'agent-talk',
      },
      'message',
    );
  }

  // The agent cannot answer, or should not. People get the question with what it found.
  // Also what it advises a person who asked, on anything the task waits for.
  // A question leaves the agent only if it is that one, so words on an older one take nothing from anybody. Null for
  // whatever it asks now.
  passedToPeople(newNote: NewNote, question: NotePosition | null = null): Task {
    this.assertAsked(newNote.voice);

    return this.noted({ ...newNote, form: 'agent-talk' }, 'message')
      .toldBy(this, newNote.at)
      .leftToPeople(question, newNote.at, 'passed-on');
  }

  // The agent answers for the goal that this task is for, so it may put the work right without being asked.
  steeredByAgent(goal: GoalId, newNote: NewNote): Task {
    this.assertSteeredFor(goal);

    if (this.awaitingReview) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} waits for an answer. Use answer-task.`,
      );
    }

    return this.noted(newNote, 'message').toldBy(this, newNote.at);
  }

  // What people wrote or could merge is theirs to delete.
  cancelledByAgent(goal: GoalId, line: LineMap, at: Date): Task {
    this.assertSteeredFor(goal);

    if (
      this.openedAPullRequest ||
      this.notes.some((note) => note.voice.isPerson)
    ) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has a pull request or words of a person, so only a person can delete it. Ask them.`,
      );
    }

    return this.deleted(line, at);
  }

  private assertSteeredFor(goal: GoalId): void {
    if (this.goal?.equals(goal) !== true) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is not for this goal.`,
      );
    }

    if (this.finished) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is completed. Start another task for what is missing.`,
      );
    }

    if (this.onHold) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is on hold. A person decides when it goes on.`,
      );
    }
  }

  // It goes first on every later question.
  takenOver(newNote: NewNote): Task {
    const agent = this.assertAsked(newNote.voice);

    if (this.followerOnlyAnswers && !this.wasTagged(agent)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} isn’t yours to take over. To hand it to you, a person must tag you on the task.`,
      );
    }

    if (this.finished) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is completed. It asks nothing more.`,
      );
    }

    return this.noted({ ...newNote, form: 'agent-talk' }, 'message')
      .toldBy(this, newNote.at)
      .takenFrom(this, agent, newNote.at);
  }

  // A person asks agents instead of the line. The task keeps waiting, and anybody can still answer it.
  tagAgents(
    agents: readonly SpeakingAgent[],
    newNote: NewNote,
    sender: ConversationViewer,
    members: TeamMembers,
  ): Task {
    this.assertSends(sender, newNote.voice);

    if (!members.includes(sender.person)) {
      throw new NotATeamMemberError();
    }

    const noted = this.noted(
      { ...newNote, form: 'agent-talk', tagged: agents },
      'message',
    );
    const tagged = this.awaitingReview
      ? noted.claimedOnAnswer(sender.person, members, sender.actors)
      : noted;

    tagged.record(
      new TaskAgentsTagged(
        this.id,
        this.workspaceId,
        agents,
        NotePosition.nextIn(this.notes),
        newNote.at,
      ),
    );

    return tagged;
  }

  // What the agent said in that note. Null when no agent wrote it.
  wordsOfAgentAt(
    at: NotePosition,
  ): { readonly agent: SpeakingAgent; readonly body: string } | null {
    const note = this.notes.find((each) => each.position.equals(at));

    return note?.voice.agent
      ? { agent: note.voice.agent, body: note.body.value }
      : null;
  }

  // Another service can send back what an agent said here, under the agent's name. Nobody else said it then.
  isEchoOfAgent(text: string): boolean {
    // A person who writes to the agent starts with its tag.
    if (/^[^\p{L}\p{N}]*@/u.test(text)) {
      return false;
    }

    const heard = wordsOnly(text);

    return this.notes.some(
      (note) =>
        note.voice.agent !== null &&
        wordsOnly(note.body.value) !== '' &&
        heard === wordsOnly(`${note.voice.agent.name} ${note.body.value}`),
    );
  }

  // The wake-up for its tag is over. People see it when it said nothing.
  tagUnanswered(agent: SpeakingAgent, tag: NotePosition, at: Date): Task {
    const answered = this.notes.some(
      (note) =>
        note.position.value > tag.value &&
        note.viewOn === null &&
        (note.voice.agent?.id.equals(agent.id) ?? false),
    );

    return answered
      ? this
      : this.noted(
          {
            line: null,
            body: TaskNoteBody.of('I couldn’t answer this.'),
            at,
            voice: Voice.agent(agent),
            form: 'agent-talk',
          },
          'message',
        ).toldBy(this, at);
  }

  get agentAnswer(): TaskNote | null {
    return (
      [...this.notes].reverse().find((note) => note.answeredBy !== null) ?? null
    );
  }

  private get questionOfAgentAnswer(): TaskNote | null {
    const answer = this.agentAnswer;

    return answer
      ? openAskIn(
          this.notes.filter(
            (note) =>
              note.position.isAtOrBefore(answer.position) &&
              !note.equals(answer),
          ),
        )
      : null;
  }

  // A person puts right what an agent answered. The line works on, with the correction. It also answers a question that
  // the line asks now, if that person may answer it. An approval or a connection still waits for its own decision.
  corrected(
    newNote: NewNote,
    sender: ConversationViewer,
    members: TeamMembers,
  ): Task {
    this.assertSends(sender, newNote.voice);

    const agent = this.agentAnswer?.voice.agent;

    if (!agent || this.finished) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has no answer of an agent to correct.`,
      );
    }

    if (!members.includes(sender.person)) {
      throw new NotATeamMemberError();
    }

    const words: NewNote = { ...newNote, form: 'correction' };
    const asked =
      this.waitsOnAQuestion && !this.onHold && this.mayBeAnsweredBy(sender)
        ? this.pendingConversation
        : null;
    const noted = asked
      ? this.answer(asked.from, words)
      : this.noted(words, 'message');
    const corrected = noted.claimedOnAnswer(
      sender.person,
      members,
      sender.actors,
    );

    corrected.record(
      new TaskToldAgent(
        this.id,
        this.workspaceId,
        agent.id,
        'corrected',
        NotePosition.nextIn(this.notes),
        newNote.at,
      ),
    );

    const question = this.questionOfAgentAnswer;

    if (question) {
      corrected.record(
        new TaskAgentAnswerCorrected(
          this.id,
          this.workspaceId,
          agent.id,
          question.at,
          newNote.at,
        ),
      );
    }

    if (asked && this.follower && !this.follower.id.equals(agent.id)) {
      corrected.record(this.toldAnswer(this.follower, newNote.at));
    }

    return corrected.leftWhereWithheld(newNote.at, 'needs-a-person');
  }

  private mayBeAnsweredBy(viewer: ConversationViewer): boolean {
    return ConversationAudience.mayAnswer(
      viewer.team,
      this.conversantOf(viewer),
    );
  }

  private toldAnswer(follower: SpeakingAgent, at: Date): TaskToldAgent {
    return new TaskToldAgent(
      this.id,
      this.workspaceId,
      follower.id,
      'answered',
      NotePosition.nextIn(this.notes),
      at,
    );
  }

  // It follows the task, or a person tagged it there.
  private assertAsked(voice: Voice): SpeakingAgent {
    const { agent } = voice;

    if (
      !agent ||
      !((this.follower?.id.equals(agent.id) ?? false) || this.wasTagged(agent))
    ) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is not yours. You can answer a task that you started, a task that you proposed or look after for your line, and any task where somebody tagged you.`,
      );
    }

    return agent;
  }

  // Only a person can tag an agent.
  private wasTagged(agent: SpeakingAgent): boolean {
    return this.notes.some((note) =>
      note.tagged.some((each) => each.id.equals(agent.id)),
    );
  }

  private assertAgentAnswers({ voice, at }: NewNote): void {
    const agent = this.assertAsked(voice);

    const denied = this.answerDenied(agent.id, at);

    if (denied) {
      throw new InvalidTaskTransitionError(
        `You cannot answer task ${this.id.value}. ${deniedWords(denied, this.troubleAgain)}`,
      );
    }
  }

  supersedesHookFailureAt(station: StationId | null): boolean {
    return station === null || this.movedOnFrom(station);
  }

  movedOnFrom(station: StationId | null): boolean {
    return (
      this.finished || (station !== null && !this.stationId.equals(station))
    );
  }

  failed(
    failure: TaskFailure,
    newNote: NewNote,
    by: RunId | null,
    line: LineMap,
    deferredMoveRank: TaskRank | null = null,
  ): Task {
    if (this.finished) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} has finished. Its failures are not put to anyone.`,
      );
    }

    if (by) {
      this.assertNoOtherRun(by, 'report a failure of it');
    }

    if (!by && this.onHold) {
      const following = failure.following(this.openFailure?.failure ?? null);

      return this.heldAside({
        ...newNote,
        form: 'failure',
        failure: following,
      });
    }

    const deferredMoveTo = by || !this.running ? null : this.deferredMoveTo;

    if (deferredMoveTo && deferredMoveRank && line.stationAt(deferredMoveTo)) {
      // It goes on at the next station, so the chat has nothing to hear.
      return this.failing(failure, by, newNote.at, line.teamId)
        .relocated(
          line,
          deferredMoveTo,
          deferredMoveRank,
          {
            ...newNote,
            body: TaskNoteBody.movedAsDeferred(
              Task.stationOn(line, deferredMoveTo).name,
              newNote.body,
            ),
            form: 'failure',
            failure,
          },
          null,
          this.deferredMover,
        )
        .detachRun(this.currentRunId);
    }

    const stopped = by ? this : this.stopped(newNote.at);
    const earlier = stopped.openFailure;
    const comesAgain =
      stopped.awaitingReview && earlier?.failure?.sameAs(failure) === true;
    // It has happened since people were last asked, with another failure in between, so they know of it. Hooks that fail in
    // turn would otherwise ask them without an end.
    const comesInTurn =
      stopped.awaitingReview && !comesAgain && stopped.toldSinceTurned(failure);
    const free =
      stopped.awaitingReview && !comesInTurn
        ? stopped.lastAskUnread()
        : stopped;

    // Counted on its own note while that is the last that people heard. After a later question, or once somebody opened the
    // conversation again, it is said again.
    if (comesAgain && !free.turnedToPeopleSince(earlier)) {
      const recurred = failure.following(earlier.failure);

      return free
        .with({
          notes: free.notes.map((note) =>
            note.position.equals(earlier.position)
              ? note.recurred(recurred)
              : note,
          ),
        })
        .failing(recurred, by, newNote.at, line.teamId);
    }

    const following = failure.following(earlier?.failure ?? null);
    const reported: NewNote = {
      ...newNote,
      form: 'failure',
      failure: following,
    };

    return (
      free.awaitingReview
        ? free
            .noted(reported, 'message')
            .leftWhereWithheld(
              newNote.at,
              newNote.stopped ? 'stopped' : 'needs-a-person',
            )
        : free.askedAbout(reported, by)
    ).failing(
      following,
      by,
      newNote.at,
      line.teamId,
      free.awaitingReview && earlier
        ? null
        : {
            reason: newNote.body,
            station: Task.stationOn(line, this.stationId).name,
          },
    );
  }

  private failing(
    failure: TaskFailure,
    by: RunId | null,
    at: Date,
    team: TeamId,
    // Null when the chat has nothing new to hear: it already heard of a failure that still waits, or the task moves on.
    told: {
      readonly reason: TaskNoteBody;
      readonly station: StationName;
    } | null = null,
  ): Task {
    const failing = this.with({});

    failing.record(
      new TaskFailed(
        failing.id,
        failing.workspaceId,
        team,
        failing.stationId,
        failure,
        by,
        at,
        by ? this.driverOf(by) : 'line',
      ),
    );

    if (told) {
      failing.reportEnding('failed', at, told);
    }

    return failing;
  }

  private stopped(at: Date): Task {
    return this.running
      ? this.with({ currentRunId: null })
          .acknowledgeNotesAt(at)
          .detachRun(this.currentRunId)
      : this;
  }

  clearFor(
    subject: ApprovalSubject,
    needed: ApprovalNeeded,
    asking: NewNote,
    by: RunId,
    intent: ApprovalIntent | null,
  ): Cleared {
    this.assertNoOtherRun(by, 'use a tool on it');

    const current = this.approvalFor(subject);

    if (current?.approval.dismisses) {
      return {
        task: this,
        check: {
          kind: 'dismissed',
          reason: current.approval.decided?.reason ?? '',
        },
      };
    }

    if (current?.approval.grantedFor(needed.askedOf)) {
      return {
        task: this.claimedApprovalAt(current.at),
        check: {
          kind: 'approved',
          claimed: current.at,
          edited: current.approval.goesAheadWith,
        },
      };
    }

    if (this.awaitingReview) {
      return { task: this, check: { kind: 'pending' } };
    }

    const askedOf = needed.askedOf;

    return {
      task: (askedOf ? this.askingOf(askedOf) : this).putToAPerson(by, {
        ...asking,
        form: 'approval',
        approval: Approval.request(subject, this.stationId, needed, intent),
      }),
      check: { kind: 'pending' },
    };
  }

  private askingOf(person: UserId): Task {
    return this.openHold ? this : this.with({ assignee: person });
  }

  askToConnect(by: RunId, asking: NewNote, ask: ConnectionAsk): AskedToConnect {
    this.assertNoOtherRun(by, 'ask a person to connect');

    if (this.awaitingReview) {
      const waiting = this.openAsk?.connectionAsk;

      return {
        task: this,
        asked:
          waiting?.answeredBy(ask.teamId, ask.integration, ask.personId) ??
          false,
      };
    }

    return {
      task: this.askingOf(ask.personId).putToAPerson(by, {
        ...asking,
        form: 'connection',
        connectionAsk: ask,
      }),
      asked: true,
    };
  }

  connectionMade(
    teamId: TeamId,
    integration: IntegrationName,
    personId: UserId,
    on: { readonly line: LineMap | null; readonly at: Date },
  ): Task | null {
    const open = this.openConversation;
    const asking = this.openAsk;
    const ask = asking?.connectionAsk;

    if (!open || !asking || !ask?.answeredBy(teamId, integration, personId)) {
      return null;
    }

    const answered = this.answer(open.from, {
      line: on.line,
      body: TaskNoteBody.connected(ask.providedBy),
      at: on.at,
      voice: Voice.person(personId),
    });

    return answered.with({
      notes: answered.notes.map((note) =>
        note.position.equals(asking.position) ? note.connectionMet() : note,
      ),
    });
  }

  returnApproval(at: NotePosition): Task {
    const returned = this.withApprovalAt(at, (note) => note.returnApproval());

    returned.record(new TaskApprovalReturned(this.id, this.workspaceId, at));

    return returned;
  }

  approvalFor(subject: ApprovalSubject): CurrentApproval | null {
    for (let at = this.notes.length - 1; at >= 0; at--) {
      const note = itemAt(this.notes, at);
      const approval = note?.approval;

      if (note && approval?.appliesTo(subject, this.stationId)) {
        return { at: note.position, approval };
      }
    }

    return null;
  }

  changesAt(
    from: NotePosition,
    decision: ApprovalDecision | null,
    edits: ApprovalEdits | null,
  ): ToolCall | null {
    if (!this.isWaitingAt(from) || decision !== 'approved' || !edits) {
      return null;
    }

    return this.openAsk?.approval?.changedBy(edits) ?? null;
  }

  private answer(
    from: NotePosition,
    newNote: NewNote,
    decision: ApprovalDecision | null = null,
    edits: ApprovalEdits | null = null,
    decides: NotePosition | null = null,
  ): Task {
    if (!this.answersItsOwnAsk(from, newNote.voice)) {
      this.assertDrivenBy(newNote.voice, 'answer it');
    }

    if (!this.isWaitingAt(from)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is not waiting on anyone at that note.`,
      );
    }

    const by = newNote.voice.author;
    const asking = this.openAsk;

    if (decision && decides && !asking?.position.equals(decides)) {
      throw new InvalidApprovalAnswerError(
        `Task ${this.id.value} asked something newer since the ask that was decided.`,
      );
    }

    if (decision && !asking?.approval) {
      throw new InvalidApprovalAnswerError(
        `Task ${this.id.value} has nothing waiting for approval at that note.`,
      );
    }

    if (edits && !decision) {
      throw new InvalidApprovalAnswerError(
        'Edits are accepted only with a decision to run.',
      );
    }

    if (decision && !by) {
      throw new InvalidApprovalAnswerError(
        'Only a person can approve or dismiss an approval request.',
      );
    }

    const noted = this.askedNotesRead(newNote.at, newNote.voice.author).noted(
      decision ? { ...newNote, form: 'decision' } : newNote,
      'answered',
    );
    const acknowledged =
      noted.running || noted.onHold
        ? noted
        : noted.acknowledgeNotesAt(newNote.at);
    const answered =
      this.awaitedTurn && !acknowledged.awaitedTurn
        ? acknowledged.with({ answeredTurnAt: newNote.at })
        : acknowledged;

    if (this.currentRunId) {
      answered.record(
        new TaskAnswered(
          this.id,
          this.workspaceId,
          this.currentRunId,
          this.awaitedTurn,
          UnknownOutcomes.cutoffOf(asking, newNote.voice, this.currentRunId),
        ),
      );
    }

    if (by && newNote.voice.isPerson && !this.onHold) {
      answered.record(
        new TaskActedOn(
          this.id,
          this.workspaceId,
          this.stationId,
          decision ?? 'answered',
          by,
          this.lastRun,
          newNote.at,
          decision ? (asking?.approval?.subject.tool ?? null) : null,
        ),
      );
    }

    return decision && by && asking
      ? answered.withApprovalAt(asking.position, (note) =>
          note.decided(
            decision,
            {
              by,
              at: newNote.at,
              reason: newNote.body.value,
            },
            edits,
          ),
        )
      : answered;
  }

  private claimedApprovalAt(at: NotePosition): Task {
    const claimed = this.withApprovalAt(at, (note) => note.approvalClaimed());

    claimed.record(new TaskApprovalClaimed(this.id, this.workspaceId, at));

    return claimed;
  }

  private withApprovalAt(
    at: NotePosition,
    change: (note: TaskNote) => TaskNote,
  ): Task {
    return this.with({
      notes: this.notes.map((note) =>
        note.position.equals(at) ? change(note) : note,
      ),
    });
  }

  private detachRun(runId: RunId | null): Task {
    if (runId) {
      this.record(new TaskRunDetached(this.id, this.workspaceId, runId));
    }

    return this;
  }

  private assertNoOtherRun(by: RunId | null, doing: string): void {
    const isCurrentRun = by ? this.hasCurrentRun(by) : !this.running;

    if (!isCurrentRun) {
      throw new InvalidTaskTransitionError(
        `Only the run working task ${this.id.value} can ${doing}.`,
      );
    }
  }

  private static stationOn(line: LineMap, stationId: StationId): Station {
    const station = line.stationAt(stationId);

    if (!station) {
      throw new UnknownStationError(stationId.value);
    }

    return station;
  }

  private assertHandMoveAllowed(
    line: LineMap,
    into: Station,
    mover: UserId,
  ): void {
    const from = Task.stationOn(line, this.stationId);
    const hold = this.openHold;
    const denial = HandMoves.denial(
      {
        stationId: this.stationId,
        hold,
        awaiting: this.awaitingReview ? { ask: this.openAsk } : null,
        finished: this.finished,
        blocked: this.blocked,
        maintenance: this.openedFrom.kind === 'maintenance',
        originStationId: this.originStationId,
      },
      line,
      into,
      mover,
    );

    if (hold && denial === 'on-hold') {
      throw new HeldForAgentChatError(this.id, hold.by);
    }
    if (denial === 'blocked') {
      this.assertNotBlockedFrom(into);
    }
    if (denial && denial !== 'on-hold' && denial !== 'blocked') {
      throw new MoveDeniedError(denial, from.name.value, into.name.value);
    }
  }

  private assertNotBlockedFrom(into: Station): void {
    if (blockedMoveTo(this, into)) {
      throw new TaskBlockedError(
        this.id,
        'waits for the tasks it is blocked by. It starts when they are completed.',
      );
    }
  }

  private noteAddedBy(next: Task): NotePosition | null {
    return next.notes.length > this.notes.length
      ? NotePosition.lastIn(next.notes)
      : null;
  }

  private actionOfMoveInto(line: LineMap, into: Station): ActionKind {
    if (into.isCompleted) {
      return 'accepted';
    }
    if (into.isBacklog) {
      return 'parked';
    }
    return this.sendsBackTo(line, into) ? 'sent-back' : 'started';
  }

  private sendsBackTo(line: LineMap, into: Station): boolean {
    return SendBack.allows(this, line, into);
  }

  private assertNotAtStation(stationId: StationId): void {
    if (this.stationId.equals(stationId)) {
      throw new InvalidTaskTransitionError(
        `Task ${this.id.value} is already at station ${stationId.value}.`,
      );
    }
  }

  private noted(
    newNote: NewNote,
    kind: TaskNoteKind,
    deferredMove: DeferredMove | null = null,
  ): Task {
    const noted = this.with(this.appendNote(newNote, kind, deferredMove));
    const added = NotePosition.lastIn(noted.notes);

    if (added) {
      noted.record(new TaskNoted(this.id, this.workspaceId, added, kind));
    }

    return noted;
  }

  private appendNote(
    newNote: NewNote,
    kind: TaskNoteKind,
    deferredMove: DeferredMove | null = null,
    move: NoteMove | null = null,
  ): { notes: readonly TaskNote[]; finishedAt: Date | null } {
    return {
      notes: [
        ...this.notes,
        TaskNote.of({
          ...newNote,
          station: newNote.line?.stationAt(this.stationId)?.name ?? null,
          stationId: this.stationId,
          kind,
          position: NotePosition.nextIn(this.notes),
          deferredMove,
          move,
          stoppedAfter:
            newNote.stopped && kind === 'asked'
              ? NotePosition.nextIn(this.notes)
              : null,
          raisedFor: kind === 'asked' ? (newNote.raisedFor ?? null) : null,
        }),
      ],
      finishedAt: this.reopenedBy(newNote) ? null : this.finishedAt,
    };
  }

  private reopenedBy(newNote: NewNote): boolean {
    return (
      !newNote.voice.isStation &&
      newNote.form !== 'agent-talk' &&
      newNote.line !== null &&
      this.reopenableOn(newNote.line)
    );
  }

  private with(part: {
    stationId?: StationId;
    rank?: TaskRank;
    currentRunId?: RunId | null;
    session?: HarnessSession | null;
    claimedBy?: RunnerId | null;
    notes?: readonly TaskNote[];
    reviewedPullRequest?: ReviewedPullRequest | null;
    marks?: readonly HeldMark[];
    finishedAt?: Date | null;
    assignee?: UserId | null;
    draftGeneration?: DraftGeneration;
    revision?: TaskRevision;
    awaitedTurn?: AwaitedTurn | null;
    answeredTurnAt?: Date | null;
    ownedPullRequests?: readonly OwnedPullRequest[];
    pullRequestsHeldMove?: DeferredMove | null;
    holds?: readonly Hold[];
    runNotStarted?: RunNotStarted | null;
    pushedHeads?: readonly PushedHead[];
    base?: Branch | null;
    blockedBy?: readonly TaskId[];
    completedBlockers?: readonly TaskId[];
    follower?: SpeakingAgent | null;
    followerOnlyAnswers?: boolean;
    firstResponder?: FirstResponder | null;
    isFollowedForLine?: boolean;
    // Spotlight writes the note then, so the note itself does not say that a person did it.
    startedOverByAPerson?: true;
  }): Task {
    const next = new Task(
      this.id,
      this.workspaceId,
      part.stationId ?? this.stationId,
      this.title,
      this.branch,
      this.description,
      part.rank ?? this.rank,
      part.currentRunId !== undefined ? part.currentRunId : this.currentRunId,
      part.session !== undefined ? part.session : this.session,
      part.claimedBy !== undefined ? part.claimedBy : this.claimedBy,
      part.notes ?? this.notes,
      this.createdAt,
      this.originStationId,
      this.createdBy,
      this.openedFrom,
      part.reviewedPullRequest !== undefined
        ? part.reviewedPullRequest
        : this.reviewedPullRequest,
      part.marks ?? this.heldMarks,
      part.finishedAt !== undefined ? part.finishedAt : this.finishedAt,
      part.assignee !== undefined ? part.assignee : this.assignee,
      this.attachments,
      this.proposedIn,
      part.draftGeneration ?? this.draftGeneration,
      part.revision ?? this.revision,
      this.version,
      part.awaitedTurn !== undefined ? part.awaitedTurn : this.awaitedTurn,
      part.answeredTurnAt !== undefined
        ? part.answeredTurnAt
        : this.answeredTurnAt,
      part.ownedPullRequests ?? this.ownedPullRequests,
      part.pullRequestsHeldMove !== undefined
        ? part.pullRequestsHeldMove
        : this.pullRequestsHeldMove,
      part.holds ?? this.holds,
      part.runNotStarted !== undefined
        ? part.runNotStarted
        : this.runNotStarted,
      part.base !== undefined ? part.base : this.base,
      part.pushedHeads ?? this.pushedHeads,
      part.blockedBy ?? this.blockedBy,
      part.completedBlockers ?? this.completedBlockers,
      this.agentCommands,
      part.follower !== undefined ? part.follower : this.follower,
      part.firstResponder !== undefined
        ? part.firstResponder
        : this.firstResponder,
      this.goal,
      part.followerOnlyAnswers ?? this.followerOnlyAnswers,
      part.isFollowedForLine ?? this.isFollowedForLine,
      this.isLedFromOutside,
    );

    next.inheritEvents(this);

    if (this.finished && !next.finished) {
      next.record(new TaskReopened(this.id, this.workspaceId));
    }

    next.tellAgentWithoutQuestion(this);

    if (next.firstResponder && !next.awaitingReview) {
      const ended = next.with({ firstResponder: null });
      const ending = NotePosition.lastIn(next.notes)?.noteIn(next.notes);

      return ending && (part.startedOverByAPerson ?? ending.byAPerson)
        ? ended.questionTakenFrom(this, ending.at)
        : ended;
    }

    const awaited = next.awaitedTurn;

    return awaited &&
      !(next.hasCurrentRun(awaited.runId) && next.awaitingReview)
      ? next.with({ awaitedTurn: null })
      : next;
  }

  private startsFrom(base: Branch, defaultBranch: Branch): boolean {
    const own =
      this.base && !this.base.equals(defaultBranch) ? this.base : null;

    return base.equals(defaultBranch)
      ? own === null
      : own !== null && base.equals(own);
  }

  pushRefusal(
    repository: Repository,
    update: RefUpdate,
  ): TaskPushRefusal | null {
    const target = update.target;

    if (target.kind !== 'branch') {
      return target;
    }

    const { branch } = target;

    if (!branch.equals(this.branch)) {
      return {
        kind: 'push-to-another-branch',
        branch,
        taskBranch: this.branch,
      };
    }

    const pushed = this.pushedHeads.find((each) => each.isIn(repository));

    return update.rewrites &&
      !update.creates &&
      !(pushed?.mayBeReplacedFrom(update.from) ?? false)
      ? { kind: 'push-rewrites-commits-of-others', branch }
      : null;
  }

  baseMerged(merged: Branch, into: Branch | null): Task {
    if (!this.base?.equals(merged)) {
      return this;
    }

    const moved = this.with({ base: into });
    moved.record(new TaskBaseMoved(this.id, this.workspaceId, merged, into));

    return moved;
  }

  leavesItsBranchWhenClosed(url: PullRequestUrl, merged: boolean): boolean {
    const others = this.ownedPullRequests.filter(
      (each) => !each.url.equals(url),
    );

    return (
      others.every((each) => !each.open) &&
      (merged || others.some((each) => each.merged))
    );
  }

  openPullRequestsIn(repository: Repository): readonly OwnedPullRequest[] {
    return this.ownedPullRequests.filter(
      (each) => each.open && (each.url.repository?.equals(repository) ?? false),
    );
  }

  pushedTo(
    repository: Repository,
    updates: readonly RefUpdate[],
    at: Date,
  ): Task {
    const own = [...updates]
      .reverse()
      .find(
        (each) => !each.deletes && (each.branch?.equals(this.branch) ?? false),
      );

    if (!own) {
      return this;
    }

    const last = this.pushedHeads.find((each) => each.isIn(repository));
    const holdsOthersCommits = own.creates
      ? false
      : !last || !own.from.equals(last.commit) || last.holdsOthersCommits;

    return this.with({
      pushedHeads: [
        ...this.pushedHeads.filter((each) => !each.isIn(repository)),
        PushedHead.of(repository, own.to, at, holdsOthersCommits),
      ],
    });
  }

  get blocked(): boolean {
    return this.blockedBy.length > 0;
  }

  waitsFor(blocker: TaskId): boolean {
    return this.blockedBy.some((each) => each.equals(blocker));
  }

  blocksMoveTo(line: LineMap, to: StationId): boolean {
    return blockedMoveTo(this, Task.stationOn(line, to));
  }

  blockBy(
    line: LineMap,
    blockedBy: readonly TaskId[],
    by: UserId,
    at: Date,
  ): Task {
    const blockers = Task.distinct(blockedBy);

    if (blockers.some((each) => each.equals(this.id))) {
      throw new InvalidTaskBlockerError('A task cannot wait for itself.');
    }

    if (
      blockers.length > 0 &&
      !mayWaitAt(Task.stationOn(line, this.stationId))
    ) {
      throw new TaskBlockedError(
        this.id,
        'has left Backlog. Only a task that has not started can wait for other tasks.',
      );
    }

    const blocked = this.blockedOnlyBy(blockers, by);

    return blocked === this
      ? this
      : blocked.noted(
          {
            line,
            body: TaskNoteBody.blockedBy(blockers.length),
            at,
            voice: Voice.person(by),
          },
          'message',
        );
  }

  blockerCompleted(
    blocker: TaskId,
    line: LineMap,
    ranksAtRelease: readonly TaskRank[],
    at: Date,
  ): Task {
    if (!this.waitsFor(blocker)) {
      return this;
    }

    const unblocked = this.blockedOnlyBy(
      this.blockedBy.filter((each) => !each.equals(blocker)),
      null,
    ).with({ completedBlockers: [...this.completedBlockers, blocker] });
    const entry = line.entry;

    if (
      unblocked.blocked ||
      !entry ||
      this.finished ||
      !Task.stationOn(line, this.stationId).isBacklog
    ) {
      return unblocked;
    }

    return unblocked.relocated(
      line,
      entry.id,
      Placement.entering('passed-on', ranksAtRelease),
      {
        line,
        body: TaskNoteBody.unblocked(entry.name),
        at,
        voice: Voice.station(),
      },
      null,
      byTheLine(),
    );
  }

  // Its completion may be heard later, and then changes nothing.
  completedBlockerDeleted(
    blocker: TaskId,
    line: LineMap,
    ranksAtRelease: readonly TaskRank[],
    at: Date,
  ): Task {
    return this.blockerCompleted(
      blocker,
      line,
      ranksAtRelease,
      at,
    ).blockerDeleted(blocker, line, at);
  }

  blockerDeleted(
    blocker: TaskId,
    line: LineMap,
    at: Date,
    shownTitle: TaskTitle | null = null,
  ): Task {
    if (this.completedBlockers.some((each) => each.equals(blocker))) {
      return this.with({
        completedBlockers: this.completedBlockers.filter(
          (each) => !each.equals(blocker),
        ),
      });
    }

    if (!this.waitsFor(blocker)) {
      return this;
    }

    const unblocked = this.blockedOnlyBy(
      this.blockedBy.filter((each) => !each.equals(blocker)),
      null,
    );

    if (unblocked.blocked) {
      return unblocked.noted(
        {
          line,
          body: TaskNoteBody.blockerDeleted(),
          at,
          voice: Voice.station(),
        },
        'message',
      );
    }

    const ask: NewNote = {
      line,
      body: TaskNoteBody.lastBlockerDeleted(shownTitle),
      at,
      voice: Voice.station(),
    };

    return unblocked.finished || unblocked.awaitingReview
      ? unblocked.noted(ask, 'message')
      : unblocked.askedAbout(ask, null);
  }

  private blockedOnlyBy(blockers: readonly TaskId[], by: UserId | null): Task {
    const same =
      blockers.length === this.blockedBy.length &&
      blockers.every((each) => this.waitsFor(each));

    if (same) {
      return this;
    }

    const changed = this.with({ blockedBy: blockers });

    changed.record(
      new TaskBlockersChanged(this.id, this.workspaceId, blockers, by),
    );

    return changed;
  }

  private static distinct<T extends { equals(other: T): boolean }>(
    items: readonly T[],
  ): readonly T[] {
    return items.filter(
      (each, at) => items.findIndex((other) => other.equals(each)) === at,
    );
  }

  deleted(line: LineMap, at: Date, by: UserId | null = null): Task {
    const gone = this.with({ currentRunId: null }).detachRun(this.currentRunId);

    gone.record(
      new TaskDeleted(
        this.id,
        this.workspaceId,
        this.title,
        this.stationId,
        this.completedOn(line),
      ),
    );
    gone.tellAgentWithoutQuestion(this, true);

    if (!this.finished) {
      gone.reportEnding('deleted', at, { by });
    }

    return gone;
  }

  equals(other: Task): boolean {
    return this.id.equals(other.id);
  }
}
