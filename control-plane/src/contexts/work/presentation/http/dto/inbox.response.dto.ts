import { ApiProperty, getSchemaPath } from '@nestjs/swagger';
import {
  APPROVAL_SUBJECTS,
  INBOX_APPROVAL_STATUSES,
  INBOX_DTO_SECTIONS,
  INBOX_RUN_STANDINGS,
  INBOX_STANDINGS,
  INBOX_NOTICE_FORMS,
  INBOX_DTO_PART_KINDS,
  INBOX_REQUEST_DTO_FORMS,
  type InboxApprovalDto,
  type InboxChatDto,
  type InboxConnectionDto,
  type InboxDtoSection,
  type InboxRunStanding,
  type InboxStanding,
  type InboxFailureDto,
  type InboxFirstUnreadDto,
  type InboxNoticeDto,
  type InboxPartDto,
  type InboxPartPreviewDto,
  type InboxRunDto,
  NOTE_FORMS,
  NOTE_HOLD_ENDS,
  NOTE_KINDS,
  NOTE_VOICES,
  type NoteMoveDto,
  type NoteResumptionDto,
  type NoticeExternalLinkDto,
} from '@work/application/dto/inbox.dto';
import { MOVE_MAKER_NAMES } from '@work/application/dto/task-move.dto';
import { PROGRESS_NAMES } from '@work/application/dto/task.dto';
import { AttachmentResponseDto } from '@work/presentation/http/dto/attachment.response.dto';
import { RunWaitingResponseDto } from '@work/presentation/http/dto/run-waiting.response.dto';
import { listChangesResponseOf } from '@work/presentation/http/list-changes';

export class InboxAuthorResponseDto {
  @ApiProperty({ example: 'b7f3c1d9-2a48-4e6b-9c05-7d1e3f8a2b64' })
  readonly id: string;

  @ApiProperty({ example: 'Leon' })
  readonly name: string;

  @ApiProperty({ nullable: true, type: String })
  readonly image: string | null;

  constructor(id: string, name: string, image: string | null) {
    this.id = id;
    this.name = name;
    this.image = image;
  }
}

export class InboxApprovalInputResponseDto {
  @ApiProperty({ example: 'issue' })
  readonly name: string;

  @ApiProperty({ example: 'ENG-12' })
  readonly value: string;

  constructor(name: string, value: string) {
    this.name = name;
    this.value = value;
  }
}

export class InboxApprovalAskedOfResponseDto {
  @ApiProperty({ example: 'user_1' })
  readonly id: string;

  @ApiProperty({ example: 'Alice Martin' })
  readonly name: string;

  constructor(id: string, name: string) {
    this.id = id;
    this.name = name;
  }
}

export class InboxApprovalResponseDto {
  @ApiProperty({
    example: 'tool-call',
    enum: [...APPROVAL_SUBJECTS],
    description:
      'Whether a tool call or a harness asking permission waits on a person',
  })
  readonly kind: string;

  @ApiProperty({
    example: 'linear.comment',
    description:
      'The tool, or the harness and the kind of action it asked about, as in claude-code execute',
  })
  readonly name: string;

  @ApiProperty({
    example: 'It posts publicly, under the team’s name.',
    description: 'Why it cannot go ahead until a person says so',
  })
  readonly because: string;

  @ApiProperty({
    type: InboxApprovalInputResponseDto,
    isArray: true,
    description: 'What it would go ahead with, exactly as it is now',
  })
  readonly inputs: readonly InboxApprovalInputResponseDto[];

  @ApiProperty({ example: 'pending', enum: [...INBOX_APPROVAL_STATUSES] })
  readonly status: string;

  @ApiProperty({
    type: InboxApprovalInputResponseDto,
    isArray: true,
    nullable: true,
    description:
      'What it was approved to run with instead, where the person changed it',
  })
  readonly edited: readonly InboxApprovalInputResponseDto[] | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example:
      'post the drain summary on ENG-412, publicly under the team’s name',
    description:
      'What the agent said it wants to do, completing “Spotlight would like to …”; absent where it said nothing, as a harness asking permission never does',
  })
  readonly intent: string | null;

  @ApiProperty({
    type: InboxApprovalAskedOfResponseDto,
    nullable: true,
    description:
      'The one person who can approve it, where it asks first because of their own rule for their connection; anyone can still dismiss it',
  })
  readonly askedOf: InboxApprovalAskedOfResponseDto | null;

  constructor(approval: InboxApprovalDto) {
    this.kind = approval.kind;
    this.name = approval.name;
    this.because = approval.because;
    this.inputs = approval.inputs.map(
      (input) => new InboxApprovalInputResponseDto(input.name, input.value),
    );
    this.status = approval.status;
    this.edited =
      approval.edited?.map(
        (input) => new InboxApprovalInputResponseDto(input.name, input.value),
      ) ?? null;
    this.intent = approval.intent;
    this.askedOf = approval.askedOf
      ? new InboxApprovalAskedOfResponseDto(
          approval.askedOf.id,
          approval.askedOf.name,
        )
      : null;
  }
}

export class InboxPartResponseDto {
  @ApiProperty({
    example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13:2',
    description:
      'The conversation (task id and the position it opened at) or the inbox request',
  })
  readonly id: string;

  @ApiProperty({
    enum: INBOX_DTO_PART_KINDS,
    example: 'memories',
    description:
      'What waits: question when a station asks, failure when a run failed or was refused and waits for an answer, memories when a run proposed memories, proposals when a run proposed tasks, alert when a station alert fired. Only question and failure block the line',
  })
  readonly kind: string;

  @ApiProperty({
    enum: [...INBOX_REQUEST_DTO_FORMS, null],
    nullable: true,
    type: String,
    example: 'memories',
    description: 'The form of the inbox request; null for a conversation',
  })
  readonly form: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'run_1',
    description:
      'What the inbox request is about: for memories and task-proposals, the run that proposed them; for alert, the alert. Null for a conversation',
  })
  readonly about: string | null;

  @ApiProperty({
    example: 2,
    description:
      'How many questions it puts to the person: one, or for task-proposals each proposed task nobody decided on yet. The unread count and the preview count in questions',
  })
  readonly asks: number;

  @ApiProperty({
    example: '2026-08-28T21:15:00.000Z',
    description: 'When it last arrived',
  })
  readonly at: string;

  @ApiProperty({ example: true, description: 'It still waits on a person' })
  readonly open: boolean;

  @ApiProperty({ example: true, description: 'Not seen yet' })
  readonly unread: boolean;

  @ApiProperty({
    example: true,
    description:
      'True when resolving the item resolves this part: it is open and the person may resolve it',
  })
  readonly resolvable: boolean;

  @ApiProperty({
    example: false,
    description:
      'True when reopening the item reopens this part: the last resolve of the item closed it, and the person may reopen it',
  })
  readonly reopenable: boolean;

  constructor(part: InboxPartDto) {
    this.id = part.id;
    this.kind = part.kind;
    this.form = part.form;
    this.about = part.about;
    this.asks = part.asks;
    this.at = part.at;
    this.open = part.open;
    this.unread = part.unread;
    this.resolvable = part.resolvable;
    this.reopenable = part.reopenable;
  }
}

export class InboxPartPreviewResponseDto {
  @ApiProperty({
    enum: INBOX_DTO_PART_KINDS,
    example: 'question',
    description:
      'The kind of the newest unread part, preferring one that blocks the line',
  })
  readonly kind: string;

  @ApiProperty({
    example: 2,
    description: 'How many unread questions are of that kind',
  })
  readonly count: number;

  constructor(preview: InboxPartPreviewDto) {
    this.kind = preview.kind;
    this.count = preview.count;
  }
}

export class InboxFirstUnreadResponseDto {
  @ApiProperty({
    example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13:2',
    description: 'The part to open at',
  })
  readonly partId: string;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 7,
    description:
      'The position of the first unread note, when the part is a conversation',
  })
  readonly position: number | null;

  constructor(first: InboxFirstUnreadDto) {
    this.partId = first.partId;
    this.position = first.position;
  }
}

export class InboxFailureResponseDto {
  @ApiProperty({
    example: 'run',
    description:
      'Where the failure came from: the run, or the hook that failed',
  })
  readonly source: string;

  @ApiProperty({
    example: 'exited',
    description: 'What kind of failure it was',
  })
  readonly code: string;

  @ApiProperty({
    example: 3,
    description:
      'How many times it happened while this was open, rather than asking again each time',
  })
  readonly occurrences: number;

  constructor(failure: InboxFailureDto) {
    this.source = failure.source;
    this.code = failure.code;
    this.occurrences = failure.occurrences;
  }
}

export class InboxConnectionResponseDto {
  @ApiProperty({ example: 'linear' })
  readonly integration: string;

  @ApiProperty({ example: 'Linear' })
  readonly integrationName: string;

  @ApiProperty({
    example: 'user_1',
    description:
      'The person asked to connect, whose connection the tool acts with',
  })
  readonly personId: string;

  @ApiProperty({ example: 'Alice Martin' })
  readonly personName: string;

  @ApiProperty({ description: 'Whether they have connected since' })
  readonly met: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'files.example.com',
    description:
      'The host that the integration now also uses, where they are asked to connect again to allow it',
  })
  readonly newHost: string | null;

  constructor(connection: InboxConnectionDto) {
    this.integration = connection.integration;
    this.integrationName = connection.integrationName;
    this.personId = connection.personId;
    this.personName = connection.personName;
    this.met = connection.met;
    this.newHost = connection.newHost;
  }
}

export class NoteResumptionResponseDto {
  @ApiProperty({
    enum: NOTE_HOLD_ENDS,
    example: 'move-on',
    description:
      'Where the task went: it runs again at its station, it moved on to another station, or it is completed',
  })
  readonly next: string;

  @ApiProperty({
    example: 'Review',
    description:
      'The station the task is at after the resume: the same station, the next one, or the completed one',
  })
  readonly station: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Moved the button into the header.',
    description: 'What the person wrote when they handed the task back',
  })
  readonly summary: string | null;

  constructor(resumption: NoteResumptionDto) {
    this.next = resumption.next;
    this.station = resumption.station;
    this.summary = resumption.summary;
  }
}

export class NoteMoveResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Backlog',
    description: 'The station the task moved to; null once it is gone',
  })
  readonly station: string | null;

  @ApiProperty({
    enum: MOVE_MAKER_NAMES,
    example: 'person',
    description:
      'Who moved the task: the line, when something happened in the world, a run, or a person',
  })
  readonly by: NoteMoveDto['by'];

  @ApiProperty({
    type: InboxAuthorResponseDto,
    nullable: true,
    description: 'The person who moved the task, when a person did',
  })
  readonly person: InboxAuthorResponseDto | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Wrong image.',
    description: 'The reason given for the move, where one was given',
  })
  readonly why: string | null;

  constructor(move: NoteMoveDto) {
    this.station = move.station;
    this.by = move.by;
    this.person = move.person
      ? new InboxAuthorResponseDto(
          move.person.id,
          move.person.name,
          move.person.image,
        )
      : null;
    this.why = move.why;
  }
}

export class NoteAgentResponseDto {
  @ApiProperty({ example: 'agent_4f1c' })
  readonly id: string;

  @ApiProperty({ example: 'Juno' })
  readonly name: string;

  constructor(id: string, name: string) {
    this.id = id;
    this.name = name;
  }
}

export class NoteAgentThreadResponseDto {
  @ApiProperty({ example: '3f8a1c6e-5d27-4b9a-8e40-7c1d2f6b9a35' })
  readonly chatId: string;

  @ApiProperty({ example: 'agent_4f1c' })
  readonly agentId: string;

  constructor(chatId: string, agentId: string) {
    this.chatId = chatId;
    this.agentId = agentId;
  }
}

export class NoteResponseDto {
  @ApiProperty({ example: 0 })
  readonly position: number;

  @ApiProperty({
    example: 'asked',
    enum: [...NOTE_KINDS],
  })
  readonly kind: string;

  @ApiProperty({
    example: 'words',
    enum: [...NOTE_FORMS],
    description: 'What it shows, which is not what it did',
  })
  readonly form: string;

  @ApiProperty({
    example: 'station',
    enum: [...NOTE_VOICES],
    description:
      'Who wrote it: the station, a person, a named agent, or the world outside it',
  })
  readonly voice: string;

  @ApiProperty({ example: 'Implementation' })
  readonly station: string;

  @ApiProperty({ example: '#edc12b' })
  readonly stationColor: string;

  @ApiProperty({ example: 2, description: 'Its place in the line, from zero' })
  readonly stationPosition: number;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The run that wrote it, whose journal it came from',
  })
  readonly runId: string | null;

  @ApiProperty({ example: 'Reproduced on restart. Needs a spec.' })
  readonly body: string;

  @ApiProperty({
    type: AttachmentResponseDto,
    isArray: true,
    description: 'The files handed over with it',
  })
  readonly attachments: readonly AttachmentResponseDto[];

  @ApiProperty({ example: '2026-08-28T21:15:00.000Z' })
  readonly at: string;

  @ApiProperty({
    type: InboxAuthorResponseDto,
    nullable: true,
    description: 'Absent where the station wrote it rather than a person',
  })
  readonly author: InboxAuthorResponseDto | null;

  @ApiProperty({
    type: InboxAuthorResponseDto,
    isArray: true,
    description:
      'The other people who wrote it with the author in a shared draft',
  })
  readonly coAuthors: readonly InboxAuthorResponseDto[];

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'github',
    description:
      'The integration it came from, where the world outside wrote it',
  })
  readonly source: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'Implementation',
    description:
      'The station the task moves to when the run in progress ends, where it arrived during that run',
  })
  readonly deferredTo: string | null;

  @ApiProperty({
    type: InboxApprovalResponseDto,
    nullable: true,
    description: 'The tool call this asks a person to approve, where it is one',
  })
  readonly approval: InboxApprovalResponseDto | null;

  @ApiProperty({
    type: InboxFailureResponseDto,
    nullable: true,
    description: 'The failure it reports, where it reports one',
  })
  readonly failure: InboxFailureResponseDto | null;

  @ApiProperty({
    type: InboxConnectionResponseDto,
    nullable: true,
    description:
      'The connection this asks a person to make, where a tool acts as them and they have not connected',
  })
  readonly connection: InboxConnectionResponseDto | null;

  @ApiProperty({
    type: NoteResumptionResponseDto,
    nullable: true,
    description:
      'How a person handed the task back to the line, where the note says so',
  })
  readonly resumption: NoteResumptionResponseDto | null;

  @ApiProperty({
    type: NoteMoveResponseDto,
    nullable: true,
    description:
      'The move of the task that this note records, where it records one',
  })
  readonly move: NoteMoveResponseDto | null;

  @ApiProperty({
    example: false,
    description:
      'Whether the station suggests closing the task, on the question it put to a person',
  })
  readonly suggestsClosing: boolean;

  @ApiProperty({
    type: NoteAgentResponseDto,
    nullable: true,
    description: 'The named agent that wrote it, when an agent did',
  })
  readonly agent: NoteAgentResponseDto | null;

  @ApiProperty({
    type: NoteAgentResponseDto,
    isArray: true,
    description:
      'The named agents that a person tagged in it. Each writes a note below it, even if it can’t answer',
  })
  readonly tagged: readonly NoteAgentResponseDto[];

  @ApiProperty({
    type: NoteAgentThreadResponseDto,
    nullable: true,
    description:
      'The thread in which a named agent looked at this question, the latest one if there are several. Only members of the team can open it. Null when there is none',
  })
  readonly agentThread: NoteAgentThreadResponseDto | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'The position of the approval or connection request that the named agent gives its view on. Null for all other notes',
  })
  readonly viewOn: number | null;

  constructor(
    position: number,
    kind: string,
    form: string,
    voice: string,
    station: string,
    stationColor: string,
    stationPosition: number,
    runId: string | null,
    body: string,
    attachments: readonly AttachmentResponseDto[],
    at: string,
    author: InboxAuthorResponseDto | null,
    coAuthors: readonly InboxAuthorResponseDto[],
    agent: NoteAgentResponseDto | null,
    tagged: readonly NoteAgentResponseDto[],
    agentThread: NoteAgentThreadResponseDto | null,
    viewOn: number | null,
    source: string | null,
    deferredTo: string | null,
    approval: InboxApprovalResponseDto | null,
    failure: InboxFailureResponseDto | null,
    connection: InboxConnectionResponseDto | null,
    resumption: NoteResumptionResponseDto | null,
    move: NoteMoveResponseDto | null,
    suggestsClosing: boolean,
  ) {
    this.position = position;
    this.kind = kind;
    this.form = form;
    this.voice = voice;
    this.station = station;
    this.stationColor = stationColor;
    this.stationPosition = stationPosition;
    this.runId = runId;
    this.body = body;
    this.attachments = attachments;
    this.at = at;
    this.author = author;
    this.coAuthors = coAuthors;
    this.agent = agent;
    this.tagged = tagged;
    this.agentThread = agentThread;
    this.viewOn = viewOn;
    this.source = source;
    this.deferredTo = deferredTo;
    this.approval = approval;
    this.failure = failure;
    this.connection = connection;
    this.resumption = resumption;
    this.move = move;
    this.suggestsClosing = suggestsClosing;
  }
}

export class FoldedVisitResponseDto {
  @ApiProperty({
    type: NoteResponseDto,
    description:
      'The first note of one station visit that the page does not show',
  })
  readonly first: NoteResponseDto;

  @ApiProperty({
    example: 4,
    description: 'The position of the last note of this visit',
  })
  readonly to: number;

  @ApiProperty({
    example: '2026-11-18T09:30:00.000Z',
    description: 'When the last note of this visit was written',
  })
  readonly endedAt: string;

  @ApiProperty({
    type: NoteResponseDto,
    nullable: true,
    description: 'The note that moved the task on from this visit',
  })
  readonly closing: NoteResponseDto | null;

  @ApiProperty({
    type: [NoteResponseDto],
    description: 'Every answer given in this visit, oldest first',
  })
  readonly answers: NoteResponseDto[];

  @ApiProperty({
    example: false,
    description:
      'Whether the station passed the task back to an earlier station at the end of this visit',
  })
  readonly passedBack: boolean;

  constructor(
    first: NoteResponseDto,
    to: number,
    endedAt: string,
    closing: NoteResponseDto | null,
    answers: NoteResponseDto[],
    passedBack: boolean,
  ) {
    this.first = first;
    this.to = to;
    this.endedAt = endedAt;
    this.closing = closing;
    this.answers = answers;
    this.passedBack = passedBack;
  }
}

export class InboxStationResponseDto {
  @ApiProperty({ example: 'Triage' })
  readonly name: string;

  @ApiProperty({ example: '#edc12b' })
  readonly color: string;

  @ApiProperty({ example: 0 })
  readonly position: number;

  constructor(name: string, color: string, position: number) {
    this.name = name;
    this.color = color;
    this.position = position;
  }
}

export class InboxCurrentStationResponseDto extends InboxStationResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'run_2',
    description:
      'The task’s latest run at this station since it arrived there, or null if it has none there yet',
  })
  readonly latestRunId: string | null;

  constructor(
    name: string,
    color: string,
    position: number,
    latestRunId: string | null,
  ) {
    super(name, color, position);
    this.latestRunId = latestRunId;
  }
}

export class InboxItemResponseDto {
  @ApiProperty({
    enum: ['task'],
    description:
      'A task, with everything on it that waits on the person: its conversation and the inbox requests raised about it',
  })
  readonly kind = 'task' as const;

  @ApiProperty({
    example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13',
    description:
      'The task. Reading an item also accepts the id of one of its parts',
  })
  readonly id: string;

  @ApiProperty({ example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13' })
  readonly taskId: string;

  @ApiProperty({ example: '9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84' })
  readonly teamId: string;

  @ApiProperty({ example: 'Fix the queue' })
  readonly title: string;

  @ApiProperty({ nullable: true, type: String })
  readonly description: string | null;

  @ApiProperty({
    type: AttachmentResponseDto,
    isArray: true,
    description: 'The files the task was created with',
  })
  readonly attachments: readonly AttachmentResponseDto[];

  @ApiProperty({ example: 'Implementation' })
  readonly station: string;

  @ApiProperty({ example: '#edc12b' })
  readonly stationColor: string;

  @ApiProperty({ example: 2, description: 'Its place in the line, from zero' })
  readonly stationPosition: number;

  @ApiProperty({ example: 4, description: 'How many stations the line has' })
  readonly stationCount: number;

  @ApiProperty({
    type: InboxStationResponseDto,
    description:
      'The station where it was created. It keeps this station when it moves',
  })
  readonly originStation: InboxStationResponseDto;

  @ApiProperty({
    type: InboxCurrentStationResponseDto,
    description: 'Where the task is now, which is where it ended up',
  })
  readonly currentStation: InboxCurrentStationResponseDto;

  @ApiProperty({ example: '2026-08-28T09:02:00.000Z' })
  readonly createdAt: string;

  @ApiProperty({ example: '2026-08-28T21:15:00.000Z' })
  readonly askedAt: string;

  @ApiProperty({
    example: false,
    description: 'True once it is resolved, and is no longer yours to answer',
  })
  readonly resolved: boolean;

  @ApiProperty({
    enum: INBOX_DTO_SECTIONS,
    example: 'open',
    description:
      'The inbox section that shows it: open, running, following or resolved. An unread item is open, unless the person follows it',
  })
  readonly section: InboxDtoSection;

  @ApiProperty({
    enum: [...INBOX_STANDINGS, null],
    nullable: true,
    type: String,
    example: 'assignee',
    description:
      'How it reaches the person: assignee when they are its assignee, asked when its open conversation waits on them to approve or connect and they are neither its assignee nor, while it has no assignee, a member of its team, team when it has no assignee and they are a member of its team (for an inbox request: when they act on the tasks of its team), following when they wrote in its task and someone else is the assignee. An assignee who cannot act on the team of the task counts as no assignee. Null for an inbox request that another person is the assignee of, for one with no assignee in a team whose tasks the person does not act on, and for a task that its assignee, or somebody who wrote in it, opens by a link while the assignee cannot act on its team',
  })
  readonly standing: InboxStanding | null;

  @ApiProperty({
    example: true,
    description:
      'True when the person can answer the conversation now. It must be open, the person must act on the tasks of its team, and they must be its assignee, the person its open ask names, or a member of its team when it has no assignee. Always false for an inbox request, which has its own actions',
  })
  readonly answerable: boolean;

  @ApiProperty({
    example: true,
    description:
      'True when the person can resolve it now. It must be open, and the person must act on the tasks of its team. A conversation can then be resolved by its assignee, or by a member of its team when it has no assignee. An inbox request can be resolved by any person who acts on the tasks of its team',
  })
  readonly resolvable: boolean;

  @ApiProperty({
    example: false,
    description:
      'True when the person can open it again. The person must act on the tasks of its team. A conversation can open again when a person resolved it, it is the last conversation of the task, and the person may answer it once it is open again: its assignee or, when it has no assignee, a member of its team',
  })
  readonly reopenable: boolean;

  @ApiProperty({
    enum: [...PROGRESS_NAMES, null],
    nullable: true,
    type: String,
    example: 'in-progress',
    description:
      'What the run on it is doing, so an answer is coming: queued until a runner takes it, then in progress, and stopping once someone asked it to stop',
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
    nullable: true,
    type: String,
    description:
      'The run working it now, whose steps can be watched as they land',
  })
  readonly runId: string | null;

  @ApiProperty({
    description:
      'Whether you may stop the run working it now while it is in progress: the run works at a station of the task, and you act on the tasks of the team',
  })
  readonly stoppableByYou: boolean;

  @ApiProperty({
    example: true,
    description: 'Something was asked here that they have not seen yet',
  })
  readonly unread: boolean;

  @ApiProperty({
    example: 3,
    description:
      'How many questions on it the person has not seen yet: one per part, or per open proposed task for task-proposals. The inbox badge is the sum of these over the open entries',
  })
  readonly unreadCount: number;

  @ApiProperty({
    type: InboxPartPreviewResponseDto,
    nullable: true,
    description:
      'What the row previews: the newest unread part, preferring one that blocks the line; once all is read, the newest part that still waits on the person. Null when nothing is unread and nothing waits',
  })
  readonly latest: InboxPartPreviewResponseDto | null;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13:2',
    description:
      'The conversation it opens on, to answer, read or resolve; null when the task has no conversation waiting on the person',
  })
  readonly conversationId: string | null;

  @ApiProperty({
    type: InboxPartResponseDto,
    isArray: true,
    description:
      'Everything on the task that waits or waited on the person, oldest first. Answered inbox requests stay as history',
  })
  readonly parts: readonly InboxPartResponseDto[];

  @ApiProperty({
    type: InboxFirstUnreadResponseDto,
    nullable: true,
    description: 'Where to open: the oldest part not seen yet',
  })
  readonly firstUnread: InboxFirstUnreadResponseDto | null;

  @ApiProperty({
    type: InboxFailureResponseDto,
    nullable: true,
    description:
      'The failure this conversation is about, where it is about one',
  })
  readonly failure: InboxFailureResponseDto | null;

  @ApiProperty({
    type: NoteResponseDto,
    nullable: true,
    description: 'The newest note of the conversation',
  })
  readonly lastNote: NoteResponseDto | null;

  constructor(item: Omit<InboxItemResponseDto, 'kind'>) {
    this.id = item.id;
    this.taskId = item.taskId;
    this.teamId = item.teamId;
    this.title = item.title;
    this.description = item.description;
    this.attachments = item.attachments;
    this.station = item.station;
    this.stationColor = item.stationColor;
    this.stationPosition = item.stationPosition;
    this.stationCount = item.stationCount;
    this.originStation = item.originStation;
    this.currentStation = item.currentStation;
    this.createdAt = item.createdAt;
    this.askedAt = item.askedAt;
    this.resolved = item.resolved;
    this.section = item.section;
    this.standing = item.standing;
    this.answerable = item.answerable;
    this.resolvable = item.resolvable;
    this.reopenable = item.reopenable;
    this.progress = item.progress;
    this.waiting = item.waiting;
    this.runId = item.runId;
    this.stoppableByYou = item.stoppableByYou;
    this.unread = item.unread;
    this.unreadCount = item.unreadCount;
    this.latest = item.latest;
    this.conversationId = item.conversationId;
    this.parts = item.parts;
    this.firstUnread = item.firstUnread;
    this.failure = item.failure;
    this.lastNote = item.lastNote;
  }
}

export class InboxItemViewResponseDto extends InboxItemResponseDto {
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The briefing of the station that opened this conversation. Only the item opened carries it, not the inbox list',
  })
  readonly briefing: string | null;

  @ApiProperty({
    type: NoteResponseDto,
    isArray: true,
    description: 'Every note of the conversation, oldest first',
  })
  readonly notes: readonly NoteResponseDto[];

  @ApiProperty({
    type: FoldedVisitResponseDto,
    isArray: true,
    description:
      'The station visits of the task outside this conversation, oldest first',
  })
  readonly folded: readonly FoldedVisitResponseDto[];

  constructor(
    item: Omit<InboxItemResponseDto, 'kind'>,
    briefing: string | null,
    notes: readonly NoteResponseDto[],
    folded: readonly FoldedVisitResponseDto[],
  ) {
    super(item);
    this.briefing = briefing;
    this.notes = notes;
    this.folded = folded;
  }
}

export class NoticeExternalLinkResponseDto {
  @ApiProperty({ example: 'https://github.com/acme/config/pull/12' })
  readonly url: string;

  @ApiProperty({ example: 'Review the pull request' })
  readonly label: string;

  constructor(link: NoticeExternalLinkDto) {
    this.url = link.url;
    this.label = link.label;
  }
}

export class InboxNoticeResponseDto {
  @ApiProperty({
    enum: ['notice'],
    description:
      'Word put to one person about their team’s work, outside any task, or to the owners and admins about the whole workspace',
  })
  readonly kind = 'notice' as const;

  @ApiProperty({ example: 'b2d9e4f1-7c3a-4e58-9b1d-6f0a2c8e5d37' })
  readonly id: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84',
    description:
      'Its team; null for a notice about the whole workspace, which goes to its owners and admins',
  })
  readonly teamId: string | null;

  @ApiProperty({
    enum: INBOX_NOTICE_FORMS,
    description:
      'ended when work the person started has ended and they may want to act on how; advice when it carries on but suggests something they could fix',
  })
  readonly form: string;

  @ApiProperty({
    example: 'The search for a better Build config stalled',
  })
  readonly headline: string;

  @ApiProperty({
    type: String,
    isArray: true,
    example: ['Fix the judge: a claim requires tests the task never needed.'],
    description: 'What happened, then what it suggests, one point each',
  })
  readonly points: readonly string[];

  @ApiProperty({
    example: 'lines/line_1/stations/station_1',
    description:
      'Where to look, as a path with an optional query within its team, or within the workspace for a notice about the whole workspace',
  })
  readonly link: string;

  @ApiProperty({
    example: 'Open the station',
    description: 'What to call the link, naming where it leads',
  })
  readonly linkLabel: string;

  @ApiProperty({
    type: NoticeExternalLinkResponseDto,
    nullable: true,
    description:
      'Where to act outside Spotlight, such as the pull request to review; the main action when present',
  })
  readonly externalLink: NoticeExternalLinkResponseDto | null;

  @ApiProperty({ example: '2026-08-28T21:15:00.000Z' })
  readonly askedAt: string;

  @ApiProperty({ example: true, description: 'Not seen yet' })
  readonly unread: boolean;

  @ApiProperty({
    example: 1,
    description: '1 while it is unread, else 0',
  })
  readonly unreadCount: number;

  @ApiProperty({
    example: false,
    description: 'True once its person resolved it',
  })
  readonly resolved: boolean;

  @ApiProperty({
    enum: INBOX_DTO_SECTIONS,
    example: 'open',
    description:
      'The inbox section that shows it: open until a person resolves it',
  })
  readonly section: InboxDtoSection;

  @ApiProperty({
    example: true,
    description:
      'True when the person can resolve it now: it is not resolved yet, and the person acts on the tasks of its team',
  })
  readonly resolvable: boolean;

  @ApiProperty({
    example: false,
    description:
      'True when the person can open it again: it is resolved, and the person acts on the tasks of its team',
  })
  readonly reopenable: boolean;

  @ApiProperty({
    example: false,
    description:
      'True while what it is about goes on, and Spotlight resolves it once that ends. Reading it settles nothing',
  })
  readonly ongoing: boolean;

  constructor(notice: InboxNoticeDto) {
    this.id = notice.id;
    this.teamId = notice.teamId;
    this.form = notice.form;
    this.headline = notice.headline;
    this.points = [...notice.points];
    this.link = notice.link;
    this.linkLabel = notice.linkLabel;
    this.externalLink = notice.externalLink
      ? new NoticeExternalLinkResponseDto(notice.externalLink)
      : null;
    this.askedAt = notice.askedAt;
    this.unread = notice.unread;
    this.unreadCount = notice.unreadCount;
    this.resolved = notice.resolved;
    this.section = notice.section;
    this.resolvable = notice.resolvable;
    this.reopenable = notice.reopenable;
    this.ongoing = notice.ongoing;
  }
}

export class InboxRunResponseDto {
  @ApiProperty({
    enum: ['run'],
    description:
      'A run on a task the person owns, working with nothing to ask them yet',
  })
  readonly kind = 'run' as const;

  @ApiProperty({
    example: 'e4b8a1c7-2d3f-4a96-8b05-7f1c9d2e6a48',
    description: 'The run',
  })
  readonly id: string;

  @ApiProperty({ example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13' })
  readonly taskId: string;

  @ApiProperty({ example: '9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84' })
  readonly teamId: string;

  @ApiProperty({ example: 'Fix the queue' })
  readonly title: string;

  @ApiProperty({
    example: 'Implementation',
    description: 'The station the run works at',
  })
  readonly station: string;

  @ApiProperty({ example: '#edc12b' })
  readonly stationColor: string;

  @ApiProperty({ example: 2, description: 'Its place in the line, from zero' })
  readonly stationPosition: number;

  @ApiProperty({ example: 4, description: 'How many stations the line has' })
  readonly stationCount: number;

  @ApiProperty({
    enum: PROGRESS_NAMES,
    example: 'in-progress',
    description:
      'Queued until a runner takes it, then in progress, and stopping once someone asked it to stop',
  })
  readonly progress: (typeof PROGRESS_NAMES)[number];

  @ApiProperty({
    type: RunWaitingResponseDto,
    nullable: true,
    description:
      'Why its queued run waits for a runner, as Spotlight last saw it; null unless it is queued, and where Spotlight has no reason yet',
  })
  readonly waiting: RunWaitingResponseDto | null;

  @ApiProperty({
    example: '2026-08-28T21:15:00.000Z',
    description: 'When the run was queued',
  })
  readonly askedAt: string;

  @ApiProperty({ enum: [false], description: 'Never unread' })
  readonly unread = false as const;

  @ApiProperty({ enum: [0], description: 'Never unread' })
  readonly unreadCount = 0 as const;

  @ApiProperty({ enum: [false], description: 'Never resolved' })
  readonly resolved = false as const;

  @ApiProperty({
    enum: INBOX_DTO_SECTIONS,
    example: 'running',
    description: 'The inbox section that shows it: running, or following',
  })
  readonly section: InboxDtoSection;

  @ApiProperty({
    enum: INBOX_RUN_STANDINGS,
    example: 'assignee',
    description:
      'How it reaches the person: assignee when they are its assignee, following when they wrote in its task and someone else is the assignee',
  })
  readonly standing: InboxRunStanding;

  @ApiProperty({ enum: [false], description: 'Never reopenable' })
  readonly reopenable = false as const;

  @ApiProperty({
    description:
      'Whether you may stop it while it is in progress: it works at a station of its task, and you act on the tasks of the team',
  })
  readonly stoppableByYou: boolean;

  constructor(entry: InboxRunDto) {
    this.id = entry.id;
    this.taskId = entry.taskId;
    this.teamId = entry.teamId;
    this.title = entry.title;
    this.station = entry.station;
    this.stationColor = entry.stationColor;
    this.stationPosition = entry.stationPosition;
    this.stationCount = entry.stationCount;
    this.progress = entry.progress;
    this.waiting = RunWaitingResponseDto.of(entry.waiting);
    this.askedAt = entry.askedAt;
    this.section = entry.section;
    this.standing = entry.standing;
    this.stoppableByYou = entry.stoppableByYou;
  }
}

export class InboxChatResponseDto {
  @ApiProperty({
    enum: ['chat'],
    description: 'An agent chat the person started',
  })
  readonly kind = 'chat' as const;

  @ApiProperty({ example: 'c3f1a9d2-6b47-4e08-8d15-9a2e7b4c0f63' })
  readonly id: string;

  @ApiProperty({ example: '9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84' })
  readonly teamId: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '5b0d7c1e-3a92-4f6d-8e47-0c9a1b2d3e4f',
    description:
      'The agent the chat is with. Null only for one from before every chat had an agent',
  })
  readonly agentId: string | null;

  @ApiProperty({ example: 'Why does the queue stall?' })
  readonly title: string;

  @ApiProperty({
    enum: [...PROGRESS_NAMES, null],
    nullable: true,
    type: String,
    example: 'in-progress',
    description: 'How far the run on the chat has come; null when none runs',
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
    example: 1,
    description: 'How many task proposals still wait for the person',
  })
  readonly openProposals: number;

  @ApiProperty({
    example: '2026-08-28T21:15:00.000Z',
    description: 'When the newest message arrived',
  })
  readonly askedAt: string;

  @ApiProperty({
    example: true,
    description: 'The agent proposed a task the person has not seen yet',
  })
  readonly unread: boolean;

  @ApiProperty({
    example: 1,
    description: '1 while it is unread, else 0',
  })
  readonly unreadCount: number;

  @ApiProperty({
    example: false,
    description: 'True once the chat is resolved and nothing runs on it',
  })
  readonly resolved: boolean;

  @ApiProperty({
    enum: INBOX_DTO_SECTIONS,
    example: 'open',
    description:
      'The inbox section that shows it: running while a run works, open until the person or an accepted proposal resolves it',
  })
  readonly section: InboxDtoSection;

  @ApiProperty({
    example: false,
    description: 'True when the person can open it again: once it is resolved',
  })
  readonly reopenable: boolean;

  constructor(entry: InboxChatDto) {
    this.id = entry.id;
    this.teamId = entry.teamId;
    this.agentId = entry.agentId;
    this.title = entry.title;
    this.progress = entry.progress;
    this.waiting = RunWaitingResponseDto.of(entry.waiting);
    this.openProposals = entry.openProposals;
    this.askedAt = entry.askedAt;
    this.unread = entry.unread;
    this.unreadCount = entry.unreadCount;
    this.resolved = entry.resolved;
    this.section = entry.section;
    this.reopenable = entry.reopenable;
  }
}

const INBOX_ENTRY = {
  oneOf: [
    { $ref: getSchemaPath(InboxItemResponseDto) },
    { $ref: getSchemaPath(InboxNoticeResponseDto) },
    { $ref: getSchemaPath(InboxRunResponseDto) },
    { $ref: getSchemaPath(InboxChatResponseDto) },
  ],
  discriminator: {
    propertyName: 'kind',
    mapping: {
      task: getSchemaPath(InboxItemResponseDto),
      notice: getSchemaPath(InboxNoticeResponseDto),
      run: getSchemaPath(InboxRunResponseDto),
      chat: getSchemaPath(InboxChatResponseDto),
    },
  },
};

export const INBOX_PAGE_SCHEMA = {
  type: 'object' as const,
  required: ['items', 'next'],
  properties: {
    items: { type: 'array' as const, items: INBOX_ENTRY },
    next: {
      type: 'string' as const,
      nullable: true,
      description: 'Pass as `before` to read the next page; null on the last',
    },
  },
};

export type InboxEntryResponseDto =
  | InboxItemResponseDto
  | InboxNoticeResponseDto
  | InboxRunResponseDto
  | InboxChatResponseDto;

export class OpenInboxEntryResponseDto {
  @ApiProperty({
    description:
      'What the entry is about. The inbox holds at most one open entry about each subject',
    example: 'task:0d9c1f0e-52a1-4a57-8c1e-6f0b8b1c2d3e',
  })
  readonly subject: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'The open entries are in this order, latest first',
  })
  readonly at: string;

  @ApiProperty(INBOX_ENTRY)
  readonly entry: InboxEntryResponseDto;

  constructor(subject: string, at: string, entry: InboxEntryResponseDto) {
    this.subject = subject;
    this.at = at;
    this.entry = entry;
  }
}

export const InboxChangesResponseDto = listChangesResponseOf(
  'InboxChangesResponseDto',
  OpenInboxEntryResponseDto,
);
