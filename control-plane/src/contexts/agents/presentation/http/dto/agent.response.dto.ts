import {
  AGENT_STANDINGS,
  type AgentSettingsDto,
  type AgentStanding,
  type TeamAgentDto,
} from '@agents/application/dto/team-agent.dto';
import {
  AGENT_MANAGERS,
  type AgentManager,
} from '@agents/domain/value-objects/agent-manager.vo';
import {
  AgentAvatarResponseDto,
  AgentRoutineResponseDto,
  AgentTasksResponseDto,
} from '@agents/presentation/http/dto/agent-parts.response.dto';
import { ApiProperty } from '@nestjs/swagger';

export class TeamAgentResponseDto {
  @ApiProperty({ example: '3f8a1c6e-5d27-4b9a-8e40-7c1d2f6b9a35' })
  readonly id: string;

  @ApiProperty({ example: '9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84' })
  readonly teamId: string;

  @ApiProperty({
    example: 'juno',
    description:
      'What Terraform calls it. It never changes, also when the agent gets another name',
  })
  readonly key: string;

  @ApiProperty({ example: 'Juno' })
  readonly name: string;

  @ApiProperty({
    example: 'Fixes flaky tests',
    description: 'What it does, in a few words. May be empty',
  })
  readonly role: string;

  @ApiProperty({ type: AgentAvatarResponseDto })
  readonly avatar: AgentAvatarResponseDto;

  @ApiProperty({
    enum: AGENT_MANAGERS,
    example: 'app',
    description:
      'Where the team changes it. The app can only pause and resume one that Terraform manages',
  })
  readonly managedBy: AgentManager;

  @ApiProperty({
    description: 'Paused, it still answers people but starts nothing by itself',
  })
  readonly paused: boolean;

  @ApiProperty({
    enum: AGENT_STANDINGS,
    example: 'active',
    description:
      'At its ceiling, it still answers people but starts nothing by itself until the next month. Close to its ceiling, it stays active: it still answers questions from tasks, but its routines and follow-ups rest',
  })
  readonly standing: AgentStanding;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly createdAt: Date;

  constructor(agent: TeamAgentDto) {
    this.id = agent.id;
    this.teamId = agent.teamId;
    this.key = agent.key;
    this.name = agent.name;
    this.role = agent.role;
    this.avatar = new AgentAvatarResponseDto(agent.avatar);
    this.managedBy = agent.managedBy;
    this.paused = agent.paused;
    this.standing = agent.standing;
    this.createdAt = agent.createdAt;
  }
}

export class AgentRightsResponseDto {
  @ApiProperty({
    description:
      'The caller may change its name, role, avatar, prompt, harness, model and effort',
  })
  readonly describes: boolean;

  @ApiProperty({
    description:
      'The caller may change its tools, lines and ceiling, and delete it',
  })
  readonly limits: boolean;

  @ApiProperty({ description: 'The caller may pause and resume it' })
  readonly pauses: boolean;

  constructor(rights: AgentSettingsDto['rights']) {
    this.describes = rights.describes;
    this.limits = rights.limits;
    this.pauses = rights.pauses;
  }
}

export class AgentSettingsResponseDto extends TeamAgentResponseDto {
  @ApiProperty({
    example: 'Ask before you change the CI setup.',
    description:
      'How it must work. Spotlight briefs it first, then adds this. May be empty',
  })
  readonly prompt: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'claude-code',
    description: 'What it runs on; null until a host connects that can run one',
  })
  readonly harness: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'claude-opus-5-5',
    description: 'Null for the default of the harness',
  })
  readonly model: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'high',
    description: 'Null for the default of the harness',
  })
  readonly effort: string | null;

  @ApiProperty({
    type: String,
    isArray: true,
    nullable: true,
    example: ['acme/api'],
    description:
      'The repositories it may use, as owner/name; null for every repository of its team',
  })
  readonly repositories: readonly string[] | null;

  @ApiProperty({
    type: String,
    isArray: true,
    example: ['sentry', 'grafana.query'],
    description:
      'The integrations it may use, with all their tools, or single tools',
  })
  readonly tools: readonly string[];

  @ApiProperty({ type: AgentTasksResponseDto })
  readonly tasks: AgentTasksResponseDto;

  @ApiProperty({
    example: 50,
    description:
      'What it may spend in a month on its own work, in whole US dollars',
  })
  readonly monthlyCeiling: number;

  @ApiProperty({
    type: AgentRoutineResponseDto,
    isArray: true,
    description: 'The routines that Terraform declares',
  })
  readonly routines: readonly AgentRoutineResponseDto[];

  @ApiProperty({ type: AgentRightsResponseDto })
  readonly rights: AgentRightsResponseDto;

  constructor(agent: AgentSettingsDto) {
    super(agent);
    this.prompt = agent.prompt;
    this.harness = agent.harness;
    this.model = agent.model;
    this.effort = agent.effort;
    this.repositories = agent.repositories;
    this.tools = agent.tools;
    this.tasks = new AgentTasksResponseDto(agent.tasks);
    this.monthlyCeiling = agent.monthlyCeiling;
    this.routines = agent.routines.map(
      (each) => new AgentRoutineResponseDto(each),
    );
    this.rights = new AgentRightsResponseDto(agent.rights);
  }
}
