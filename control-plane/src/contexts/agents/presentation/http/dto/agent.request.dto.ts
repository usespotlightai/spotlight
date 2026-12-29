import {
  AGENT_COLORS,
  AGENT_SHAPES,
} from '@agents/domain/value-objects/agent-look.vo';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EFFORTS } from '@shared-kernel/domain/value-objects/effort.vo';

export class AgentAvatarRequestDto {
  @ApiProperty({ enum: AGENT_SHAPES, example: 'flower' })
  readonly shape!: string;

  @ApiProperty({ enum: AGENT_COLORS, example: 'amber' })
  readonly color!: string;
}

export class AddAgentRequestDto {
  @ApiProperty({
    example: 'Juno',
    description:
      'One word that starts with a letter, of at most 24 characters. No other agent in the workspace may have it',
  })
  readonly name!: string;

  @ApiPropertyOptional({
    example: 'Fixes flaky tests',
    description: 'What it does, in at most 80 characters',
  })
  readonly role?: string;

  @ApiPropertyOptional({
    type: AgentAvatarRequestDto,
    nullable: true,
    description: 'Left out, it gets one that no other agent of the team has',
  })
  readonly avatar?: AgentAvatarRequestDto | null;
}

export class ChangeAgentRequestDto {
  @ApiPropertyOptional({ example: 'Juno' })
  readonly name?: string;

  @ApiPropertyOptional({ example: 'Fixes flaky tests' })
  readonly role?: string;

  @ApiPropertyOptional({ type: AgentAvatarRequestDto })
  readonly avatar?: AgentAvatarRequestDto;

  @ApiPropertyOptional({ example: 'Ask before you change the CI setup.' })
  readonly prompt?: string;

  @ApiPropertyOptional({
    example: 'claude-code',
    description:
      'Another harness starts with its own default model and effort, unless the same change names them',
  })
  readonly harness?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'claude-opus-5-5',
    description: 'Null for the default of the harness',
  })
  readonly model?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    enum: [...EFFORTS, null],
    example: 'high',
    description: 'Null for the default of the harness',
  })
  readonly effort?: string | null;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    example: ['sentry', 'grafana.query'],
    description:
      'The integrations it may use, with all their tools, or single tools. Replaces the list. Only workspace admins',
  })
  readonly tools?: string[];

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    example: ['delivery'],
    description:
      'The keys of the lines it may start tasks on by itself. Replaces the list. Only workspace admins',
  })
  readonly lines?: string[];

  @ApiPropertyOptional({
    example: 50,
    description:
      'What it may spend in a month on its own work, in whole US dollars. Only workspace admins',
  })
  readonly monthlyCeiling?: number;
}
