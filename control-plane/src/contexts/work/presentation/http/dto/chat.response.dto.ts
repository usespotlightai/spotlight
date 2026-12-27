import { ApiProperty } from '@nestjs/swagger';
import {
  CHAT_MESSAGE_KIND_NAMES,
  CHAT_PULL_REQUEST_STATE_NAMES,
  CHAT_SCOPE_NAMES,
  TASK_ENDING_STATE_NAMES,
} from '@work/application/dto/chat.dto';
import { PROGRESS_NAMES } from '@work/application/dto/task.dto';
import { AttachmentResponseDto } from '@work/presentation/http/dto/attachment.response.dto';
import { InboxAuthorResponseDto } from '@work/presentation/http/dto/inbox.response.dto';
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
  ) {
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

  constructor(
    taskId: string,
    title: string,
    state: string,
    pullRequests: readonly string[],
    reason: string | null,
    station: string | null,
  ) {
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

export class ChatMessageResponseDto {
  @ApiProperty({ example: 0 })
  readonly position: number;

  @ApiProperty({
    enum: CHAT_MESSAGE_KIND_NAMES,
    example: 'message',
    description:
      'What the message is: message from a person, proposed task, opened pull request, happened on a task, ended task, or failed run. A failed message holds the reason the run gave in its body.',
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
  }
}

export class ChatResponseDto extends ChatSummaryResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The run answering now',
  })
  readonly runId: string | null;

  @ApiProperty({ type: ChatMessageResponseDto, isArray: true })
  readonly messages: readonly ChatMessageResponseDto[];

  constructor(
    summary: ChatSummaryResponseDto,
    runId: string | null,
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
    );
    this.runId = runId;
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
