import { ApiProperty } from '@nestjs/swagger';
import { PROPOSAL_STATES } from '@work/domain/lifecycles/task-proposal.lifecycle';

export class ProposalBlockerResponseDto {
  @ApiProperty({ example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13' })
  readonly taskId: string;

  @ApiProperty({ example: 'API: add priority' })
  readonly title: string;

  constructor(taskId: string, title: string) {
    this.taskId = taskId;
    this.title = title;
  }
}

export class ProposalResponseDto {
  @ApiProperty({ example: '7b2c9e14-3a5d-4c8f-b6e1-9d0a2f7c5b43' })
  readonly lineId: string;

  @ApiProperty({ type: String, nullable: true, example: 'Default' })
  readonly lineName: string | null;

  @ApiProperty({ example: 'd41f0a2c-8b7e-4f19-9d3a-6c5e2b1a4f80' })
  readonly stationId: string;

  @ApiProperty({ type: String, nullable: true, example: 'Implementation' })
  readonly stationName: string | null;

  @ApiProperty({ type: String, nullable: true, example: '#edc12b' })
  readonly stationColor: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 2,
    description: 'The position of the station on its line, from 0',
  })
  readonly stationPosition: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 5,
    description: 'How many stations its line has',
  })
  readonly stationCount: number | null;

  @ApiProperty({ example: 'Back off retries exponentially' })
  readonly title: string;

  @ApiProperty({ type: String, nullable: true })
  readonly description: string | null;

  @ApiProperty({ enum: PROPOSAL_STATES, example: 'open' })
  readonly state: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The task it became, once created',
  })
  readonly taskId: string | null;

  @ApiProperty({
    type: [Number],
    example: [3],
    description:
      'The earlier proposals it waits for, by the position of their message in a chat or by their number on a task. Each must become a task before this one can',
  })
  readonly blockedBy: readonly number[];

  @ApiProperty({
    type: [ProposalBlockerResponseDto],
    description:
      'The existing tasks of the team it waits for. It starts when each is completed',
  })
  readonly blockedByTasks: readonly ProposalBlockerResponseDto[];

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 9,
    description:
      'The later proposal that replaced it, by the position of its message in a chat or by its number on a task. Null unless it is replaced, and for a proposal replaced before Spotlight kept this',
  })
  readonly replacedBy: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Too risky before the release',
    description:
      'Why a person dismissed it. Null unless it is dismissed and they said why',
  })
  readonly dismissedBecause: string | null;

  constructor(
    lineId: string,
    lineName: string | null,
    stationId: string,
    stationName: string | null,
    stationColor: string | null,
    stationPosition: number | null,
    stationCount: number | null,
    title: string,
    description: string | null,
    state: string,
    taskId: string | null,
    blockedBy: readonly number[],
    blockedByTasks: readonly ProposalBlockerResponseDto[],
    replacedBy: number | null,
    dismissedBecause: string | null,
  ) {
    this.lineId = lineId;
    this.lineName = lineName;
    this.stationId = stationId;
    this.stationName = stationName;
    this.stationColor = stationColor;
    this.stationPosition = stationPosition;
    this.stationCount = stationCount;
    this.title = title;
    this.description = description;
    this.state = state;
    this.taskId = taskId;
    this.blockedBy = blockedBy;
    this.blockedByTasks = blockedByTasks;
    this.replacedBy = replacedBy;
    this.dismissedBecause = dismissedBecause;
  }
}
