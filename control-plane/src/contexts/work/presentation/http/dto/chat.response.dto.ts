import { ApiProperty } from '@nestjs/swagger';
import {
  CHAT_MESSAGE_KIND_NAMES,
  CHAT_RENEWAL_REASON_NAMES,
  CHAT_RUN_PURPOSE_NAMES,
  LOOK_SKIPPED_REASON_NAMES,
  CHAT_PULL_REQUEST_STATE_NAMES,
  CHAT_SCOPE_NAMES,
  TASK_ENDING_STATE_NAMES,
} from '@work/application/dto/chat.dto';
import type { InboxApprovalDto } from '@work/application/dto/inbox.dto';
import { PROGRESS_NAMES } from '@work/application/dto/task.dto';
import { AgentWaitsForResponseDto } from '@work/presentation/http/dto/agent-presence.response.dto';
import { AttachmentResponseDto } from '@work/presentation/http/dto/attachment.response.dto';
import {
  InboxApprovalResponseDto,
  InboxAuthorResponseDto,
} from '@work/presentation/http/dto/inbox.response.dto';
import { ProposalResponseDto } from '@work/presentation/http/dto/proposal.response.dto';
import { RunWaitingResponseDto } from '@work/presentation/http/dto/run-waiting.response.dto';
import { listChangesResponseOf } from '@work/presentation/http/list-changes';
import { pageResponseOf } from '@work/presentation/http/paging';

export class ChatTargetStationResponseDto {
  @ApiProperty()
  readonly lineId: string;

  @ApiProperty({ example: 'delivery' })
  readonly lineKey: string;

  @ApiProperty({ example: 'Delivery' })
  readonly lineName: string;

  @ApiProperty()
  readonly stationId: string;

  @ApiProperty({ example: 'implementation' })
  readonly stationKey: string;

  @ApiProperty({ example: 'Implementation' })
  readonly stationName: string;

  constructor(from: {
    lineId: string;
    lineKey: string;
    lineName: string;
    stationId: string;
    stationKey: string;
    stationName: string;
  }) {
    this.lineId = from.lineId;
    this.lineKey = from.lineKey;
    this.lineName = from.lineName;
    this.stationId = from.stationId;
    this.stationKey = from.stationKey;
    this.stationName = from.stationName;
  }
}

export class ChatSummaryResponseDto {
  @ApiProperty({ example: '0b8f5e2c-4d1a-4b7e-9c3f-6a2d8e1f5b90' })
  readonly id: string;

  @ApiProperty({ example: 'Let’s plan how retries should back off.' })
  readonly title: string;

  @ApiProperty({
    enum: CHAT_SCOPE_NAMES,
    description:
      'Who shares the chat: private is one person’s, main and thread are the team’s',
  })
  readonly scope: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The named agent in the chat, if any',
  })
  readonly agentId: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'The position of the message in the agent’s main chat that a person started the thread from. Null for any other chat',
  })
  readonly startedFrom: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'claude-code',
    description: 'Null until its agent has one',
  })
  readonly harness: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'claude-opus-5' })
  readonly model: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'high' })
  readonly effort: string | null;

  @ApiProperty({ type: String, isArray: true, example: ['acme/api'] })
  readonly repositories: readonly string[];

  @ApiProperty({
    type: () => ChatTargetStationResponseDto,
    nullable: true,
    description: 'The station that the chat must improve, if any',
  })
  readonly targetStation: ChatTargetStationResponseDto | null;

  @ApiProperty({ example: '2026-09-14T09:00:00.000Z' })
  readonly createdAt: string;

  @ApiProperty({ example: '2026-09-14T09:05:00.000Z' })
  readonly updatedAt: string;

  @ApiProperty({
    enum: [...PROGRESS_NAMES, null],
    nullable: true,
    type: String,
    example: 'in-progress',
    description:
      'What the run answering it is doing: queued until a runner takes it, then in progress, and stopping once someone asked it to stop. Null while nothing answers.',
  })
  readonly progress: string | null;

  @ApiProperty({
    type: RunWaitingResponseDto,
    nullable: true,
    description:
      'Why its queued run waits for a runner, as Spotlight last saw it; null unless it is queued, and where Spotlight has no reason yet',
  })
  readonly waiting: RunWaitingResponseDto | null;

  @ApiProperty({
    example: false,
    description:
      "Whether it is the starter's turn: an unread proposal, or an agent reply not yet resolved, while no run is working on it.",
  })
  readonly waitingForYou: boolean;

  @ApiProperty({
    example: false,
    description: 'Whether something in it is new to the caller',
  })
  readonly unread: boolean;

  constructor(
    id: string,
    title: string,
    scope: string,
    agentId: string | null,
    harness: string | null,
    model: string | null,
    effort: string | null,
    repositories: readonly string[],
    targetStation: ChatTargetStationResponseDto | null,
    createdAt: string,
    updatedAt: string,
    progress: string | null,
    waiting: RunWaitingResponseDto | null,
    waitingForYou: boolean,
    unread: boolean,
    startedFrom: number | null,
  ) {
    this.startedFrom = startedFrom;
    this.id = id;
    this.title = title;
    this.scope = scope;
    this.agentId = agentId;
    this.harness = harness;
    this.model = model;
    this.effort = effort;
    this.repositories = repositories;
    this.targetStation = targetStation;
    this.createdAt = createdAt;
    this.updatedAt = updatedAt;
    this.progress = progress;
    this.waiting = waiting;
    this.waitingForYou = waitingForYou;
    this.unread = unread;
  }
}

export class ChatPullRequestResponseDto {
  @ApiProperty({
    example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13',
    description: 'The task that tracks the pull request',
  })
  readonly taskId: string;

  @ApiProperty({ example: 'https://github.com/acme/web/pull/7' })
  readonly url: string;

  @ApiProperty({
    enum: CHAT_PULL_REQUEST_STATE_NAMES,
    example: 'held',
    description:
      'held: the task waits on hold for this chat. line: the line has the task. completed: the task completed. gone: the task was deleted',
  })
  readonly state: string;

  @ApiProperty({ type: String, nullable: true, example: 'Default' })
  readonly lineName: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'Code review' })
  readonly stationName: string | null;

  @ApiProperty({ type: String, nullable: true, example: '#edc12b' })
  readonly stationColor: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 3,
    description: 'The position of the task’s station on its line, from 0',
  })
  readonly stationPosition: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 5,
    description: 'How many stations its line has',
  })
  readonly stationCount: number | null;

  constructor(
    taskId: string,
    url: string,
    state: string,
    lineName: string | null,
    stationName: string | null,
    stationColor: string | null,
    stationPosition: number | null,
    stationCount: number | null,
  ) {
    this.taskId = taskId;
    this.url = url;
    this.state = state;
    this.lineName = lineName;
    this.stationName = stationName;
    this.stationColor = stationColor;
    this.stationPosition = stationPosition;
    this.stationCount = stationCount;
  }
}

export class ChatTaskEndingResponseDto {
  @ApiProperty({ example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13' })
  readonly taskId: string;

  @ApiProperty({ example: 'Retries back off exponentially' })
  readonly title: string;

  @ApiProperty({ enum: TASK_ENDING_STATE_NAMES, example: 'completed' })
  readonly state: string;

  @ApiProperty({
    type: String,
    isArray: true,
    example: ['https://github.com/acme/web/pull/7'],
  })
  readonly pullRequests: readonly string[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'What the task said when it failed',
  })
  readonly reason: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Build',
    description: 'The station where the task failed',
  })
  readonly station: string | null;

  @ApiProperty({
    type: InboxAuthorResponseDto,
    nullable: true,
    description: 'The person who completed or deleted it by hand',
  })
  readonly by: InboxAuthorResponseDto | null;

  constructor(
    taskId: string,
    title: string,
    state: string,
    pullRequests: readonly string[],
    reason: string | null,
    station: string | null,
    by: InboxAuthorResponseDto | null,
  ) {
    this.by = by;
    this.taskId = taskId;
    this.title = title;
    this.state = state;
    this.pullRequests = pullRequests;
    this.reason = reason;
    this.station = station;
  }
}

export class ChatTraceResponseDto {
  @ApiProperty({ example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13' })
  readonly taskId: string;

  @ApiProperty({ example: 'Retries back off exponentially' })
  readonly title: string;

  constructor(taskId: string, title: string) {
    this.taskId = taskId;
    this.title = title;
  }
}

export class ChatWakeUpCauseResponseDto {
  @ApiProperty({
    example: 'routine',
    description:
      'Why the agent woke up: a question of a task, an ended task, a routine, a follow-up it planned, or because a person resumed it',
  })
  readonly kind: string;

  @ApiProperty({ example: 'Check main' })
  readonly subject: string;

  @ApiProperty({
    example: false,
    description: 'Whether it was due while the agent could not start work',
  })
  readonly late: boolean;

  constructor(kind: string, subject: string, late: boolean) {
    this.kind = kind;
    this.subject = subject;
    this.late = late;
  }
}

export class ChatWakeUpResponseDto {
  @ApiProperty({ type: ChatWakeUpCauseResponseDto, isArray: true })
  readonly causes: readonly ChatWakeUpCauseResponseDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'main',
    description: 'What it checked, when it found nothing worth saying',
  })
  readonly quiet: string | null;

  @ApiProperty({
    example: false,
    description:
      'Whether Spotlight ended it because the agent took too long to answer a question',
  })
  readonly tookTooLong: boolean;

  constructor(
    causes: readonly ChatWakeUpCauseResponseDto[],
    quiet: string | null,
    tookTooLong: boolean,
  ) {
    this.causes = causes;
    this.quiet = quiet;
    this.tookTooLong = tookTooLong;
  }
}

export class ChatRenewalResponseDto {
  @ApiProperty({
    enum: CHAT_RENEWAL_REASON_NAMES,
    example: 'size',
    description:
      'Why the chat went on in a new session: it was full, it was quiet, or its harness changed',
  })
  readonly reason: string;

  @ApiProperty({
    description: 'What the agent wrote down before it, as Markdown',
  })
  readonly summary: string;

  constructor(reason: string, summary: string) {
    this.reason = reason;
    this.summary = summary;
  }
}

export class ChatUnseenTaskResponseDto {
  @ApiProperty({ example: 'task_1' })
  readonly id: string;

  @ApiProperty({ example: 'Remove the old login' })
  readonly title: string;

  constructor(id: string, title: string) {
    this.id = id;
    this.title = title;
  }
}

export class ChatSkippedLookResponseDto {
  @ApiProperty({
    enum: LOOK_SKIPPED_REASON_NAMES,
    example: 'paused',
    description:
      'Why the agent did not look: it was paused, or near or at its monthly ceiling',
  })
  readonly because: string;

  @ApiProperty({ type: ChatUnseenTaskResponseDto, isArray: true })
  readonly tasks: readonly ChatUnseenTaskResponseDto[];

  constructor(because: string, tasks: readonly ChatUnseenTaskResponseDto[]) {
    this.because = because;
    this.tasks = tasks;
  }
}

export class ChatApprovalResponseDto extends InboxApprovalResponseDto {
  @ApiProperty({
    type: InboxAuthorResponseDto,
    nullable: true,
    description: 'Who approved or dismissed it',
  })
  readonly decidedBy: InboxAuthorResponseDto | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'What they wrote with their decision',
  })
  readonly reason: string | null;

  constructor(
    asked: InboxApprovalDto,
    decidedBy: InboxAuthorResponseDto | null,
    reason: string | null,
  ) {
    super(asked);
    this.decidedBy = decidedBy;
    this.reason = reason;
  }
}

export class ChatMessageResponseDto {
  @ApiProperty({ example: 0 })
  readonly position: number;

  @ApiProperty({
    enum: CHAT_MESSAGE_KIND_NAMES,
    example: 'message',
    description:
      'What the message is: message from a person, proposed task, opened pull request, happened on a task, ended task, failed run, skipped look for related work, or approval the agent asks for. A failed message holds the reason the run gave in its body.',
  })
  readonly kind: string;

  @ApiProperty({ example: 'Let’s plan how retries should back off.' })
  readonly body: string;

  @ApiProperty({ example: '2026-09-14T09:00:00.000Z' })
  readonly at: string;

  @ApiProperty({ type: InboxAuthorResponseDto, nullable: true })
  readonly author: InboxAuthorResponseDto | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The run that proposed it, opened it or failed',
  })
  readonly runId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The run that took up this message',
  })
  readonly takenUpBy: string | null;

  @ApiProperty({ type: AttachmentResponseDto, isArray: true })
  readonly attachments: readonly AttachmentResponseDto[];

  @ApiProperty({
    type: ChatTraceResponseDto,
    isArray: true,
    description: 'Traces shared with the agent',
  })
  readonly traces: readonly ChatTraceResponseDto[];

  @ApiProperty({ type: ProposalResponseDto, nullable: true })
  readonly proposal: ProposalResponseDto | null;

  @ApiProperty({
    type: ChatPullRequestResponseDto,
    nullable: true,
    description: 'The pull request the agent opened, on an opened message',
  })
  readonly pullRequest: ChatPullRequestResponseDto | null;

  @ApiProperty({
    type: ChatTaskEndingResponseDto,
    nullable: true,
    description:
      'How a task that this chat proposed ended, on a task-ended message',
  })
  readonly taskEnding: ChatTaskEndingResponseDto | null;

  @ApiProperty({
    type: ChatWakeUpResponseDto,
    nullable: true,
    description: 'Why its agent started by itself, on a wake-up message',
  })
  readonly wakeUp: ChatWakeUpResponseDto | null;

  @ApiProperty({
    type: ChatRenewalResponseDto,
    nullable: true,
    description: 'The summary the chat went on from, on a renewed message',
  })
  readonly renewal: ChatRenewalResponseDto | null;

  @ApiProperty({
    type: ChatSkippedLookResponseDto,
    nullable: true,
    description:
      'The completed tasks whose related work the agent did not look for, on a look-skipped message',
  })
  readonly skippedLook: ChatSkippedLookResponseDto | null;

  @ApiProperty({
    type: ChatApprovalResponseDto,
    nullable: true,
    description:
      'The tool call the agent asked approval for, on an approval message',
  })
  readonly approval: ChatApprovalResponseDto | null;

  @ApiProperty({
    type: AgentWaitsForResponseDto,
    nullable: true,
    description:
      'Whom an open proposal or approval waits for. Null where nobody was asked, as in a private chat',
  })
  readonly waitsFor: AgentWaitsForResponseDto | null;

  constructor(
    position: number,
    kind: string,
    body: string,
    at: string,
    author: InboxAuthorResponseDto | null,
    runId: string | null,
    takenUpBy: string | null,
    attachments: readonly AttachmentResponseDto[],
    traces: readonly ChatTraceResponseDto[],
    proposal: ProposalResponseDto | null,
    pullRequest: ChatPullRequestResponseDto | null,
    taskEnding: ChatTaskEndingResponseDto | null,
    wakeUp: ChatWakeUpResponseDto | null,
    renewal: ChatRenewalResponseDto | null,
    skippedLook: ChatSkippedLookResponseDto | null,
    approval: ChatApprovalResponseDto | null,
    waitsFor: AgentWaitsForResponseDto | null,
  ) {
    this.position = position;
    this.kind = kind;
    this.body = body;
    this.at = at;
    this.author = author;
    this.runId = runId;
    this.takenUpBy = takenUpBy;
    this.attachments = attachments;
    this.traces = traces;
    this.proposal = proposal;
    this.pullRequest = pullRequest;
    this.taskEnding = taskEnding;
    this.wakeUp = wakeUp;
    this.renewal = renewal;
    this.skippedLook = skippedLook;
    this.approval = approval;
    this.waitsFor = waitsFor;
  }
}

export class ChatResponseDto extends ChatSummaryResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The run answering now',
  })
  readonly runId: string | null;

  @ApiProperty({
    enum: CHAT_RUN_PURPOSE_NAMES,
    nullable: true,
    description:
      'What the run answering now does: it answers people, it works by itself, or it writes a summary',
  })
  readonly runPurpose: string | null;

  @ApiProperty({ type: ChatMessageResponseDto, isArray: true })
  readonly messages: readonly ChatMessageResponseDto[];

  constructor(
    summary: ChatSummaryResponseDto,
    runId: string | null,
    runPurpose: string | null,
    messages: readonly ChatMessageResponseDto[],
  ) {
    super(
      summary.id,
      summary.title,
      summary.scope,
      summary.agentId,
      summary.harness,
      summary.model,
      summary.effort,
      summary.repositories,
      summary.targetStation,
      summary.createdAt,
      summary.updatedAt,
      summary.progress,
      summary.waiting,
      summary.waitingForYou,
      summary.unread,
      summary.startedFrom,
    );
    this.runId = runId;
    this.runPurpose = runPurpose;
    this.messages = messages;
  }
}

export const ChatSummaryPageResponseDto = pageResponseOf(
  ChatSummaryResponseDto,
);

export const ChatChangesResponseDto = listChangesResponseOf(
  'ChatChangesResponseDto',
  ChatSummaryResponseDto,
);
