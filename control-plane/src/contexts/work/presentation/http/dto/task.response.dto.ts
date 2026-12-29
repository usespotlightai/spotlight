import { ApiProperty } from '@nestjs/swagger';
import { MESSAGE_OUTCOME_NAMES } from '@work/application/dto/task-run.dto';
import {
  HAND_MOVE_DENIAL_NAMES,
  PROGRESS_NAMES,
  TASK_ORIGIN_NAMES,
  type TaskOriginName,
} from '@work/application/dto/task.dto';
import { AttachmentResponseDto } from '@work/presentation/http/dto/attachment.response.dto';
import { pageResponseOf } from '@work/presentation/http/paging';

export class TaskNoteResponseDto {
  @ApiProperty({ example: 0 })
  readonly position: number;

  @ApiProperty({ example: 'Implementation' })
  readonly station: string;

  @ApiProperty({ example: 'No runner finished the run after 3 attempts.' })
  readonly body: string;

  constructor(position: number, station: string, body: string) {
    this.position = position;
    this.station = station;
    this.body = body;
  }
}

export class TaskPersonResponseDto {
  @ApiProperty({ example: 'f2b1c9d4-3e57-4a80-9c62-1d8e5f0a7b34' })
  readonly id: string;

  @ApiProperty({ example: 'Ada Lovelace' })
  readonly name: string;

  @ApiProperty({
    example: 'https://example.com/ada.png',
    nullable: true,
    type: String,
  })
  readonly image: string | null;

  constructor(id: string, name: string, image: string | null) {
    this.id = id;
    this.name = name;
    this.image = image;
  }
}

export class TaskHoldResponseDto {
  @ApiProperty({ type: TaskPersonResponseDto })
  readonly by: TaskPersonResponseDto;

  @ApiProperty({ example: '2026-11-16T09:15:00.000Z' })
  readonly startedAt: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The run of the last turn, where the person talks to the agent',
  })
  readonly runId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The station an event asked to move the task to while it was on hold. The task moves there when the line resumes at its station.',
  })
  readonly heldMoveTo: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The agent chat that holds the task while it works on the pull request itself',
  })
  readonly chatId: string | null;

  @ApiProperty({
    description:
      'Whether the caller can send the agent turns while the task is on hold',
  })
  readonly viewerDrives: boolean;

  @ApiProperty({
    description:
      'Whether the caller can resume the line or move the task while it is on hold',
  })
  readonly viewerEnds: boolean;

  constructor(
    by: TaskPersonResponseDto,
    startedAt: string,
    runId: string | null,
    heldMoveTo: string | null,
    chatId: string | null,
    viewerDrives: boolean,
    viewerEnds: boolean,
  ) {
    this.by = by;
    this.startedAt = startedAt;
    this.runId = runId;
    this.heldMoveTo = heldMoveTo;
    this.chatId = chatId;
    this.viewerDrives = viewerDrives;
    this.viewerEnds = viewerEnds;
  }
}

export class TaskRunNotStartedResponseDto {
  @ApiProperty({
    example: 'claude-code',
    description:
      'The agent the station names, which Spotlight could not start. A different agent on the station, or a Spotlight version that knows this one, lets the run start',
  })
  readonly harness: string;

  constructor(harness: string) {
    this.harness = harness;
  }
}

export class TaskHandMoveResponseDto {
  @ApiProperty({ example: 'd41f0a2c-8b7e-4f19-9d3a-6c5e2b1a4f80' })
  readonly stationId: string;

  @ApiProperty({
    enum: [...HAND_MOVE_DENIAL_NAMES, null],
    nullable: true,
    type: String,
    example: 'between-work-stations',
    description:
      'Why a person may not move the task to this station: a completed task stays completed, only runs move a task between work stations (except a maintenance task, which a person may move to any work station), the task is on hold for someone else, or it waits for the tasks it is blocked by. Null where the person may move it there.',
  })
  readonly denial: string | null;

  @ApiProperty({
    example: ['b2e6f9a1-4c3d-4e8f-a7b0-5d1c2e3f4a56'],
    type: [String],
    description:
      'The work stations that the move skips: the ones before this station, when the task starts from the backlog',
  })
  readonly skips: readonly string[];

  @ApiProperty({
    example: false,
    description:
      'Whether the move sends the finished task back to this station, with a reason that the next run reads: an earlier work station, or one its station passes to',
  })
  readonly sendsBack: boolean;

  @ApiProperty({
    example: false,
    description:
      'Whether the move takes a maintenance task to a work station that its station does not pass to. Spotlight filed it at the line’s maintenance station, and a person may move it to any work station that runs an agent',
  })
  readonly reroutes: boolean;

  constructor(
    stationId: string,
    denial: string | null,
    skips: readonly string[],
    sendsBack: boolean,
    reroutes: boolean,
  ) {
    this.stationId = stationId;
    this.denial = denial;
    this.skips = skips;
    this.sendsBack = sendsBack;
    this.reroutes = reroutes;
  }
}

export class LinkedStationResponseDto {
  @ApiProperty({ example: '#f59e0b', description: 'The station colour' })
  readonly color: string;

  @ApiProperty({
    example: 0,
    description: 'Where the station is on its line, from 0 at Backlog',
  })
  readonly position: number;

  @ApiProperty({ example: 5, description: 'How many stations its line has' })
  readonly count: number;

  constructor(color: string, position: number, count: number) {
    this.color = color;
    this.position = position;
    this.count = count;
  }
}

export class LinkedTaskResponseDto {
  @ApiProperty({ example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13' })
  readonly id: string;

  @ApiProperty({
    example: 'Web 1/4: add the timeline API',
    nullable: true,
    type: String,
    description: 'Null for a task on a team the caller does not see',
  })
  readonly title: string | null;

  @ApiProperty({
    example: '9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84',
    description: 'The team whose line the task is on',
  })
  readonly teamId: string;

  @ApiProperty({
    type: LinkedStationResponseDto,
    nullable: true,
    description:
      'The station the task is at. Null for a task on a team the caller does not see',
  })
  readonly station: LinkedStationResponseDto | null;

  constructor(
    id: string,
    title: string | null,
    teamId: string,
    station: LinkedStationResponseDto | null,
  ) {
    this.id = id;
    this.title = title;
    this.teamId = teamId;
    this.station = station;
  }
}

export class TaskReviewResponseDto {
  @ApiProperty({
    example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13:5',
    description: 'The inbox conversation waiting on a person',
  })
  readonly conversationId: string;

  constructor(conversationId: string) {
    this.conversationId = conversationId;
  }
}

export class TaskResponseDto {
  @ApiProperty({ example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13' })
  readonly id: string;

  @ApiProperty({ example: 'd41f0a2c-8b7e-4f19-9d3a-6c5e2b1a4f80' })
  readonly stationId: string;

  @ApiProperty({
    example: 3,
    description:
      'How many times it has moved; a move names the revision it was based on',
  })
  readonly revision: number;

  @ApiProperty({ example: 'Fix the queue' })
  readonly title: string;

  @ApiProperty({
    example: '## Steps\n\nReproduce, then fix.',
    nullable: true,
    type: String,
    description: 'Markdown',
  })
  readonly description: string | null;

  @ApiProperty({
    type: AttachmentResponseDto,
    isArray: true,
    description: 'The files it was created with',
  })
  readonly attachments: readonly AttachmentResponseDto[];

  @ApiProperty({ example: '2026-08-27T09:15:00.000Z' })
  readonly createdAt: string;

  @ApiProperty({
    enum: [...PROGRESS_NAMES, null],
    nullable: true,
    type: String,
    example: 'in-progress',
    description:
      'What its current run is doing: queued until a runner takes it, then in progress, and stopping once someone asked it to stop. Null without a run at work.',
  })
  readonly progress: string | null;

  @ApiProperty({
    type: TaskReviewResponseDto,
    nullable: true,
    description: 'Where an open question is answered, or null for none',
  })
  readonly awaitingReview: TaskReviewResponseDto | null;

  @ApiProperty({
    description:
      'Whether the open question waits for you: you act on the tasks of the team, and you are the assignee, it asks you by name, or the task has no assignee and you are a member of the team. False for a question someone else owes.',
  })
  readonly waitingForYou: boolean;

  @ApiProperty({
    enum: MESSAGE_OUTCOME_NAMES,
    example: 'message',
    description:
      'What a message from you to the task does. A message to the task puts nothing on hold, so it is never holds, not-on-team or moved-on. answer: it answers the open question. drives: it drives the next turn while a person holds the task. reopens: it sends the finished task back to its station, where a run starts again if an agent works there. waits-for-chat: it goes to the agent chat that holds the task, and the chat takes it up at once. The station agent reads it once the task is handed back to the line. message: it adds a message, and starts a run that did not start. awaits-another: it is refused, because the question waits for another person, unless it tags an agent and you are a member of the team. not-acting: it is refused, because you do not act on the tasks of the team.',
  })
  readonly yourMessage: string;

  @ApiProperty({
    description:
      'Whether the line finished the task. A message to a finished task sends it back to its station, unless it finished at the completed station.',
  })
  readonly finished: boolean;

  @ApiProperty({
    example: ['https://github.com/acme/widgets/pull/7'],
    type: [String],
    description:
      'The pull requests this task ended in, one for each repository, the first opened first',
  })
  readonly pullRequests: readonly string[];

  @ApiProperty({
    type: TaskPersonResponseDto,
    nullable: true,
    description:
      'The person who created it. The task comes back to this person',
  })
  readonly createdBy: TaskPersonResponseDto | null;

  @ApiProperty({
    type: TaskPersonResponseDto,
    nullable: true,
    description: 'The team member who owns the work, or nobody where unclaimed',
  })
  readonly assignee: TaskPersonResponseDto | null;

  @ApiProperty({
    type: TaskNoteResponseDto,
    nullable: true,
    description:
      'The last note on this task, and the station where it was written',
  })
  readonly note: TaskNoteResponseDto | null;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'linear',
    description:
      'The integration that opened it, or null where a person created it',
  })
  readonly source: string | null;

  @ApiProperty({
    enum: TASK_ORIGIN_NAMES,
    enumName: 'TaskOrigin',
    example: 'person',
    description:
      'Who opened the task: a person, an integration, or maintenance, which files a task to fix the cause of a repeated correction',
  })
  readonly origin: TaskOriginName;

  @ApiProperty({
    type: TaskHoldResponseDto,
    nullable: true,
    description:
      'The person who drives the task at its station in place of the line, or null where the line drives it',
  })
  readonly hold: TaskHoldResponseDto | null;

  @ApiProperty({
    type: TaskRunNotStartedResponseDto,
    nullable: true,
    description:
      'Why no run works the task at its station: Spotlight tried to start the station’s agent and could not. Null while a run works it, or when nothing tried',
  })
  readonly runNotStarted: TaskRunNotStartedResponseDto | null;

  @ApiProperty({
    type: [TaskHandMoveResponseDto],
    description:
      'Each station of the line, and whether the caller may move the task there by hand. While the task waits on a question, the stations its station passes work to are open too, as they are to its agent. Empty where the task is on no line the caller reads.',
  })
  readonly handMoves: readonly TaskHandMoveResponseDto[];

  @ApiProperty({
    type: [LinkedTaskResponseDto],
    description:
      'The open tasks this task waits for. It waits in Backlog until each is completed, then Spotlight moves it to the first station of its line. Empty for a task that waits for nothing',
  })
  readonly blockedBy: readonly LinkedTaskResponseDto[];

  @ApiProperty({
    type: [LinkedTaskResponseDto],
    description:
      'The open tasks that wait for this task. Each starts when this task and its other blockers are completed. Empty for a task that blocks nothing',
  })
  readonly blocks: readonly LinkedTaskResponseDto[];

  @ApiProperty({
    type: [LinkedTaskResponseDto],
    description:
      'The tasks linked to this task by a blocker that is completed: the completed tasks it waited for, and the tasks that waited for it. Empty for a task with no such link',
  })
  readonly related: readonly LinkedTaskResponseDto[];

  @ApiProperty({
    example: true,
    description:
      'Whether the task can start to wait for other tasks: only a task that has not started can',
  })
  readonly blockable: boolean;

  @ApiProperty({
    example: true,
    description:
      'Whether a person may start the task’s run over at its station (`POST /teams/{teamId}/tasks/{taskId}/start-over`): true while a run works the task, waits on a person, or left a session the next run would resume',
  })
  readonly startsOver: boolean;

  @ApiProperty({
    enum: ['image', 'setup', 'prompt'],
    isArray: true,
    example: ['image'],
    description:
      'What of the line’s configuration changed since the task’s current run started: its runner image, a repository’s setup, or the station’s prompt. Answering continues that run as it was; starting over uses the configuration as it is now. Empty while no run holds the task, or nothing changed',
  })
  readonly configurationChanged: readonly ('image' | 'setup' | 'prompt')[];

  constructor(
    id: string,
    stationId: string,
    revision: number,
    title: string,
    description: string | null,
    attachments: readonly AttachmentResponseDto[],
    createdAt: string,
    progress: string | null,
    awaitingReview: TaskReviewResponseDto | null,
    waitingForYou: boolean,
    yourMessage: string,
    finished: boolean,
    pullRequests: readonly string[],
    createdBy: TaskPersonResponseDto | null,
    assignee: TaskPersonResponseDto | null,
    note: TaskNoteResponseDto | null,
    source: string | null,
    origin: TaskOriginName,
    hold: TaskHoldResponseDto | null,
    runNotStarted: TaskRunNotStartedResponseDto | null,
    handMoves: readonly TaskHandMoveResponseDto[],
    blockedBy: readonly LinkedTaskResponseDto[],
    blocks: readonly LinkedTaskResponseDto[],
    related: readonly LinkedTaskResponseDto[],
    blockable: boolean,
    startsOver: boolean,
    configurationChanged: readonly ('image' | 'setup' | 'prompt')[],
  ) {
    this.id = id;
    this.stationId = stationId;
    this.revision = revision;
    this.title = title;
    this.description = description;
    this.attachments = attachments;
    this.createdAt = createdAt;
    this.progress = progress;
    this.awaitingReview = awaitingReview;
    this.waitingForYou = waitingForYou;
    this.yourMessage = yourMessage;
    this.finished = finished;
    this.pullRequests = pullRequests;
    this.createdBy = createdBy;
    this.assignee = assignee;
    this.note = note;
    this.source = source;
    this.origin = origin;
    this.hold = hold;
    this.runNotStarted = runNotStarted;
    this.handMoves = handMoves;
    this.blockedBy = blockedBy;
    this.blocks = blocks;
    this.related = related;
    this.blockable = blockable;
    this.startsOver = startsOver;
    this.configurationChanged = configurationChanged;
  }
}

export const TaskPageResponseDto = pageResponseOf(TaskResponseDto);

export class BoardTaskResponseDto {
  @ApiProperty({
    example: 'i5',
    description: 'Where the task stands on the board, in text order',
  })
  readonly rank: string;

  @ApiProperty({ type: TaskResponseDto })
  readonly task: TaskResponseDto;

  constructor(rank: string, task: TaskResponseDto) {
    this.rank = rank;
    this.task = task;
  }
}

export class BoardChangesResponseDto {
  @ApiProperty({
    description:
      'True when `tasks` is every task on the board. The caller then drops every task it holds',
  })
  readonly whole: boolean;

  @ApiProperty({ type: [BoardTaskResponseDto] })
  readonly tasks: BoardTaskResponseDto[];

  @ApiProperty({
    type: [String],
    description: 'The changed tasks that are not on the board',
  })
  readonly removed: string[];

  @ApiProperty({
    description: 'The value to give as `since` in the next request',
  })
  readonly position: string;

  constructor(input: BoardChangesResponseDto) {
    this.whole = input.whole;
    this.tasks = input.tasks;
    this.removed = input.removed;
    this.position = input.position;
  }
}
