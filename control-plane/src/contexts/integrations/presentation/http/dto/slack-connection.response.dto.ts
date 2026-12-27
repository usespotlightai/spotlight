import type { SlackConnectionDto } from '@integrations/application/dto/slack-connection.dto';
import { ApiProperty } from '@nestjs/swagger';

class AgentInSlackResponseDto {
  @ApiProperty()
  readonly agentId: string;

  @ApiProperty({
    enum: ['creating', 'waiting', 'ready'],
    description: 'waiting: somebody has to install its app in Slack',
  })
  readonly status: SlackConnectionDto['agents'][number]['status'];

  constructor(agent: SlackConnectionDto['agents'][number]) {
    this.agentId = agent.agentId;
    this.status = agent.status;
  }
}

export class SlackConnectionResponseDto {
  @ApiProperty({
    description: 'Whether this Spotlight can make Slack apps for agents',
  })
  readonly available: boolean;

  @ApiProperty({ enum: ['not-connected', 'connected', 'disconnecting'] })
  readonly status: SlackConnectionDto['status'];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The name of the Slack workspace',
  })
  readonly account: string | null;

  @ApiProperty({ type: AgentInSlackResponseDto, isArray: true })
  readonly agents: readonly AgentInSlackResponseDto[];

  constructor(connection: SlackConnectionDto) {
    this.available = connection.available;
    this.status = connection.status;
    this.account = connection.account;
    this.agents = connection.agents.map(
      (each) => new AgentInSlackResponseDto(each),
    );
  }
}
