import { ApiProperty } from '@nestjs/swagger';
import {
  GOAL_STATE_NAMES,
  type GoalDto,
  type GoalTaskDto,
  type GoalTermsDto,
} from '@work/application/dto/goal.dto';
import {
  GOAL_TASK_STATES,
  type GoalTaskState,
} from '@work/application/ports/goal-progress.port';

export class GoalTermsResponseDto {
  @ApiProperty({ description: 'What done means, as Markdown' })
  readonly doneWhen: string;

  @ApiProperty({
    type: [String],
    description: 'The lines where its agent may start tasks',
  })
  readonly lineIds: readonly string[];

  @ApiProperty({
    example: 200,
    description: 'What the runs of its tasks may cost, in whole US dollars',
  })
  readonly budgetDollars: number;

  constructor(terms: GoalTermsDto) {
    this.doneWhen = terms.doneWhen;
    this.lineIds = terms.lineIds;
    this.budgetDollars = terms.budgetDollars;
  }
}

export class GoalTaskResponseDto {
  @ApiProperty()
  readonly id: string;

  @ApiProperty({ example: 'Limit the gateway' })
  readonly title: string;

  @ApiProperty()
  readonly lineId: string;

  @ApiProperty()
  readonly stationId: string;

  @ApiProperty({
    enum: GOAL_TASK_STATES,
    enumName: 'GoalTaskState',
    description:
      'waits starts once other tasks are completed. finished has no work left for an agent, but is not at Completed yet, for example because nobody merged its pull requests.',
  })
  readonly state: GoalTaskState;

  @ApiProperty({ type: String, isArray: true })
  readonly openPullRequests: readonly string[];

  constructor(task: GoalTaskDto) {
    this.id = task.id;
    this.title = task.title;
    this.lineId = task.lineId;
    this.stationId = task.stationId;
    this.state = task.state;
    this.openPullRequests = task.openPullRequests;
  }
}

export class GoalResponseDto {
  @ApiProperty()
  readonly id: string;

  @ApiProperty({ description: 'The agent that owns it' })
  readonly agentId: string;

  @ApiProperty({ description: 'The chat where its agent proposed it' })
  readonly chatId: string;

  @ApiProperty({ description: 'The run that proposed it' })
  readonly runId: string;

  @ApiProperty({ example: 'Limit every endpoint' })
  readonly title: string;

  @ApiProperty({ enum: GOAL_STATE_NAMES, enumName: 'GoalState' })
  readonly state: GoalDto['state'];

  @ApiProperty({ type: GoalTermsResponseDto })
  readonly terms: GoalTermsResponseDto;

  @ApiProperty({
    type: GoalTermsResponseDto,
    nullable: true,
    description: 'Other terms that its agent asks a person to approve',
  })
  readonly wantedTerms: GoalTermsResponseDto | null;

  @ApiProperty({ description: 'How its agent means to get there' })
  readonly plan: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'How its agent checked that it is done',
  })
  readonly report: string | null;

  @ApiProperty({ type: String, nullable: true })
  readonly approvedById: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly proposedAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  readonly endedAt: string | null;

  @ApiProperty({
    example: 41.2,
    description: 'What the ended runs of its tasks cost, in US dollars',
  })
  readonly spentDollars: number;

  @ApiProperty({ description: 'Ended runs without a known cost' })
  readonly unpricedRuns: number;

  @ApiProperty({ type: [GoalTaskResponseDto], description: 'Oldest first' })
  readonly tasks: readonly GoalTaskResponseDto[];

  @ApiProperty({ description: 'Whether the caller may approve or stop it' })
  readonly canDecide: boolean;

  constructor(goal: GoalDto) {
    this.id = goal.id;
    this.agentId = goal.agentId;
    this.chatId = goal.chatId;
    this.runId = goal.runId;
    this.title = goal.title;
    this.state = goal.state;
    this.terms = new GoalTermsResponseDto(goal.terms);
    this.wantedTerms =
      goal.wantedTerms && new GoalTermsResponseDto(goal.wantedTerms);
    this.plan = goal.plan;
    this.report = goal.report;
    this.approvedById = goal.approvedById;
    this.proposedAt = goal.proposedAt.toISOString();
    this.endedAt = goal.endedAt?.toISOString() ?? null;
    this.spentDollars = goal.spentDollars;
    this.unpricedRuns = goal.unpricedRuns;
    this.tasks = goal.tasks.map((each) => new GoalTaskResponseDto(each));
    this.canDecide = goal.canDecide;
  }
}
