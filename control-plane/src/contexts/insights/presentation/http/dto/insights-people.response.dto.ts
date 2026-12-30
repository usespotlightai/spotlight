import type {
  AdoptionDto,
  AgentAnswersDto,
  HumanLoadDeltasDto,
  HumanLoadDto,
  InsightsPeopleDto,
  PersonUseDto,
} from '@insights/application/dto/insights.dto';
import {
  DeltaResponseDto,
  deltaResponseOf,
  InsightsPeriodResponseDto,
  SpreadResponseDto,
} from '@insights/presentation/http/dto/insights-common.response.dto';
import { ApiProperty } from '@nestjs/swagger';

export class HumanLoadResponseDto {
  @ApiProperty({
    example: 9,
    description:
      'Times a station put a task to a person in the inbox. A question that an agent has first counts once it reaches people',
  })
  readonly asks: number;

  @ApiProperty({ example: 21, description: 'Tasks worked in the period' })
  readonly tasks: number;

  @ApiProperty({ nullable: true, type: Number, example: 0.43 })
  readonly asksPerTask: number | null;

  @ApiProperty({
    type: SpreadResponseDto,
    description:
      'From when people got a question to the person’s answer. Leaves out what an agent answered, and what a person took while an agent had it',
  })
  readonly toAnswer: SpreadResponseDto;

  @ApiProperty({
    example: 1,
    description: 'Asks nobody has answered yet, no person and no agent',
  })
  readonly unanswered: number;

  @ApiProperty({
    example: 4,
    description: 'Runs whose resolution is sent back',
  })
  readonly sentBack: number;

  @ApiProperty({ nullable: true, type: Number, example: 0.12 })
  readonly sentBackRate: number | null;

  @ApiProperty({
    example: 2,
    description: 'Tool approvals and permissions people dismissed',
  })
  readonly dismissed: number;

  @ApiProperty({ type: String, isArray: true })
  readonly askedTaskIds: readonly string[];

  @ApiProperty({ type: String, isArray: true })
  readonly dismissedTaskIds: readonly string[];

  constructor(load: HumanLoadDto) {
    this.asks = load.asks;
    this.tasks = load.tasks;
    this.asksPerTask = load.asksPerTask;
    this.toAnswer = new SpreadResponseDto(load.toAnswer);
    this.unanswered = load.unanswered;
    this.sentBack = load.sentBack;
    this.sentBackRate = load.sentBackRate;
    this.dismissed = load.dismissed;
    this.askedTaskIds = load.askedTaskIds;
    this.dismissedTaskIds = load.dismissedTaskIds;
  }
}

export class HumanLoadDeltasResponseDto {
  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'Inbox asks per task against the period before',
  })
  readonly asksPerTask: DeltaResponseDto | null;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'The median time to answer against the period before',
  })
  readonly toAnswer: DeltaResponseDto | null;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'The sent-back rate against the period before, in points',
  })
  readonly sentBackRate: DeltaResponseDto | null;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'Dismissed approvals against the period before',
  })
  readonly dismissed: DeltaResponseDto | null;

  constructor(changes: HumanLoadDeltasDto) {
    this.asksPerTask = deltaResponseOf(changes.asksPerTask);
    this.toAnswer = deltaResponseOf(changes.toAnswer);
    this.sentBackRate = deltaResponseOf(changes.sentBackRate);
    this.dismissed = deltaResponseOf(changes.dismissed);
  }
}

export class PersonUseResponseDto {
  @ApiProperty({ example: 'user_ada' })
  readonly personId: string;

  @ApiProperty({ nullable: true, type: String, example: 'Ada Lovelace' })
  readonly name: string | null;

  @ApiProperty({ example: 3 })
  readonly tasksOpened: number;

  @ApiProperty({
    example: 12,
    description:
      'Moves, answers, approvals, dismissals, sends-back, and holds that end with the reason The line got it wrong',
  })
  readonly actions: number;

  @ApiProperty({ example: 2, description: 'Agent chats they started' })
  readonly chats: number;

  @ApiProperty({
    example: '2026-09-12T08:00:00.000Z',
    description: 'The first time they did anything on the team',
  })
  readonly firstSeenAt: string;

  @ApiProperty({ example: '2026-09-30T16:00:00.000Z' })
  readonly lastActiveAt: string;

  @ApiProperty({
    description: 'They first did anything on the team this period',
  })
  readonly isNew: boolean;

  constructor(use: PersonUseDto) {
    this.personId = use.personId;
    this.name = use.name;
    this.tasksOpened = use.tasksOpened;
    this.actions = use.actions;
    this.chats = use.chats;
    this.firstSeenAt = use.firstSeenAt;
    this.lastActiveAt = use.lastActiveAt;
    this.isNew = use.isNew;
  }
}

export class AdoptionResponseDto {
  @ApiProperty({ example: 5, description: 'People active this period' })
  readonly activeCount: number;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'Active people against the period before',
  })
  readonly activeChange: DeltaResponseDto | null;

  @ApiProperty({
    example: 2,
    description: 'People whose first activity on the team was this period',
  })
  readonly newAdopterCount: number;

  @ApiProperty({ example: 3, description: 'People active in the last 7 days' })
  readonly weeklyCount: number;

  @ApiProperty({
    example: 5,
    description: 'People active in the last 30 days',
  })
  readonly monthlyCount: number;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.6,
    description: 'Weekly over monthly active people',
  })
  readonly stickiness: number | null;

  @ApiProperty({
    type: PersonUseResponseDto,
    isArray: true,
    description: 'What each person active this period did',
  })
  readonly people: readonly PersonUseResponseDto[];

  constructor(adoption: AdoptionDto) {
    this.activeCount = adoption.activeCount;
    this.activeChange = deltaResponseOf(adoption.activeChange);
    this.newAdopterCount = adoption.newAdopterCount;
    this.weeklyCount = adoption.weeklyCount;
    this.monthlyCount = adoption.monthlyCount;
    this.stickiness = adoption.stickiness;
    this.people = adoption.people.map((each) => new PersonUseResponseDto(each));
  }
}

// Why people got questions that an agent had first and did not pass on itself.
export class QuestionsLeftResponseDto {
  @ApiProperty({
    example: 1,
    description: 'It did not answer in time',
  })
  readonly tooLate: number;

  @ApiProperty({
    example: 1,
    description: 'Its run failed, or none could start',
  })
  readonly runFailed: number;

  @ApiProperty({
    example: 1,
    description: 'Its run ended and it had not answered',
  })
  readonly saidNothing: number;

  @ApiProperty({
    example: 1,
    description: 'It had reached its monthly ceiling',
  })
  readonly atCeiling: number;

  @ApiProperty({
    example: 1,
    description: 'It was paused. Does not count against the agent',
  })
  readonly paused: number;

  @ApiProperty({
    example: 1,
    description: 'It was deleted. Does not count against the agent',
  })
  readonly agentGone: number;

  @ApiProperty({
    example: 1,
    description:
      'A person stopped the run of the task or of the agent. Does not count against the agent',
  })
  readonly stopped: number;

  @ApiProperty({
    example: 1,
    description:
      'Only a person could answer it by then, as after the same failure again. Does not count against the agent',
  })
  readonly needsAPerson: number;

  @ApiProperty({
    example: 0,
    description:
      'Its team chat had read text from outside the team, so it could only read and propose tasks. Does not count against the agent',
  })
  readonly mayNotAnswer: number;

  @ApiProperty({
    example: 0,
    description:
      'Nobody knows why, as for questions from before Spotlight noted it. Does not count against the agent',
  })
  readonly notKnown: number;

  constructor({ left, leftUnknown }: AgentAnswersDto) {
    this.tooLate = left['too-late'];
    this.runFailed = left['run-failed'];
    this.saidNothing = left['said-nothing'];
    this.atCeiling = left['at-ceiling'];
    this.paused = left.paused;
    this.agentGone = left['agent-gone'];
    this.stopped = left.stopped;
    this.needsAPerson = left['needs-a-person'];
    this.mayNotAnswer = left['may-not-answer'];
    this.notKnown = leftUnknown;
  }
}

export class AgentAnswersResponseDto {
  @ApiProperty({
    example: 12,
    description: 'Questions an agent answered before people got them',
  })
  readonly answered: number;

  @ApiProperty({
    example: 3,
    description:
      'Questions an agent had first and passed on to people. From an older server, also those that people got for another reason',
  })
  readonly passedOn: number;

  @ApiProperty({
    example: 1,
    description:
      'Answers of agents that a person corrected, also answers to questions that people already had',
  })
  readonly corrected: number;

  @ApiProperty({
    type: QuestionsLeftResponseDto,
    nullable: true,
    description:
      'Why people got the other questions that an agent had first. An older server does not send it',
  })
  readonly reasons: QuestionsLeftResponseDto | null;

  @ApiProperty({
    type: Number,
    example: 0.8,
    nullable: true,
    description:
      'Share of the questions that agents answered or passed on, of these and those they did not get to: too late, run failed, said nothing or at the ceiling. Null when there is none. An older server does not send it',
  })
  readonly handledShare: number | null;

  constructor(answers: AgentAnswersDto) {
    this.answered = answers.answered;
    this.passedOn = answers.left['passed-on'];
    this.reasons = new QuestionsLeftResponseDto(answers);
    this.handledShare = answers.handledShare;
    this.corrected = answers.corrected;
  }
}

export class InsightsPeopleResponseDto {
  @ApiProperty({ type: InsightsPeriodResponseDto })
  readonly period: InsightsPeriodResponseDto;

  @ApiProperty({ type: HumanLoadResponseDto, description: 'This period' })
  readonly load: HumanLoadResponseDto;

  @ApiProperty({
    type: HumanLoadDeltasResponseDto,
    description: 'How the load moved against the period before, as long',
  })
  readonly loadChanges: HumanLoadDeltasResponseDto;

  @ApiProperty({
    type: AgentAnswersResponseDto,
    nullable: true,
    description:
      'What agents did with the questions of tasks this period. An older server does not send it',
  })
  readonly agentAnswers: AgentAnswersResponseDto | null;

  @ApiProperty({ type: AdoptionResponseDto })
  readonly adoption: AdoptionResponseDto;

  constructor(people: InsightsPeopleDto) {
    this.period = new InsightsPeriodResponseDto(people.period);
    this.load = new HumanLoadResponseDto(people.load);
    this.loadChanges = new HumanLoadDeltasResponseDto(people.loadChanges);
    this.agentAnswers = new AgentAnswersResponseDto(people.agentAnswers);
    this.adoption = new AdoptionResponseDto(people.adoption);
  }
}
