import type {
  AgentRecord,
  AgentRoutineRecord,
} from '@agents/application/contracts/agent-record.contract';
import {
  AGENT_COLORS,
  AGENT_SHAPES,
} from '@agents/domain/value-objects/agent-look.vo';
import { TASK_FILINGS } from '@agents/domain/value-objects/task-policy.vo';
import { ApiProperty } from '@nestjs/swagger';

export class AgentAvatarResponseDto {
  @ApiProperty({ enum: AGENT_SHAPES, example: 'flower' })
  readonly shape: string;

  @ApiProperty({ enum: AGENT_COLORS, example: 'amber' })
  readonly color: string;

  constructor(avatar: AgentRecord['avatar']) {
    this.shape = avatar.shape;
    this.color = avatar.color;
  }
}

export class AgentTasksResponseDto {
  @ApiProperty({
    type: String,
    isArray: true,
    example: ['delivery'],
    description: 'The keys of the lines it may start tasks on by itself',
  })
  readonly lines: readonly string[];

  @ApiProperty({
    enum: TASK_FILINGS,
    example: 'automatic',
    description:
      'Whether it starts tasks on those lines by itself or proposes them. On other lines it always proposes them',
  })
  readonly file: string;

  @ApiProperty({
    example: 2,
    description: 'How many tasks that it started may be open at once',
  })
  readonly maxOpen: number;

  constructor(tasks: AgentRecord['tasks']) {
    this.lines = tasks.lines;
    this.file = tasks.file;
    this.maxOpen = tasks.maxOpen;
  }
}

export class AgentRoutineResponseDto {
  @ApiProperty({ example: 'shared-causes' })
  readonly key: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '0 8 * * 1-5',
    description: 'When it starts; null for one that an event starts',
  })
  readonly cron: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Europe/Luxembourg',
    description: 'The time zone of its schedule',
  })
  readonly timezone: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description:
      'The event that starts it, as in github.checks.failed; null for one with a schedule',
  })
  readonly on: string | null;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    example: {},
    description: 'What the event must say, by field',
  })
  readonly match: Readonly<Record<string, string>>;

  @ApiProperty({ example: 'Read the incidents that ended since last time.' })
  readonly instruction: string;

  constructor(routine: AgentRoutineRecord) {
    this.key = routine.key;
    this.cron = routine.cron;
    this.timezone = routine.timezone;
    this.on = routine.on;
    this.match = routine.match;
    this.instruction = routine.instruction;
  }
}
