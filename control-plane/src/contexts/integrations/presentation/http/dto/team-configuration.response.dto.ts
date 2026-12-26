import type {
  TeamIntegrationDto,
  TeamIntegrationSpecDto,
} from '@integrations/application/dto/team-integrations.dto';
import {
  CONNECTION_PROBLEMS,
  INTEGRATION_CONNECTION_STATUSES,
} from '@integrations/domain/services/integration-connection-status';
import { ACTS_AS } from '@integrations/domain/value-objects/acts-as.vo';
import { ApiProperty } from '@nestjs/swagger';

export class ApiSpecViewResponseDto {
  @ApiProperty({
    enum: ['openapi', 'graphql', 'mcp'],
    example: 'openapi',
    description:
      'The kind of API spec that its tools are generated from: an OpenAPI document, a GraphQL schema or an MCP server',
  })
  readonly kind: string;

  @ApiProperty({
    type: 'integer',
    example: 19,
    description: 'How many tools were generated from it',
  })
  readonly tools: number;

  @ApiProperty({
    format: 'date-time',
    example: '2026-10-05T12:00:00.000Z',
    description: 'When Spotlight last fetched the spec',
  })
  readonly readAt: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description:
      'Why it could not be read when it was last requested. The tools from the last good read stay available',
  })
  readonly problem: string | null;

  constructor(spec: TeamIntegrationSpecDto) {
    this.kind = spec.kind;
    this.tools = spec.tools;
    this.readAt = spec.readAt;
    this.problem = spec.problem;
  }
}

export class IntegrationViewResponseDto {
  @ApiProperty({
    description: 'The name of the integration, as in slack',
    example: 'linear',
  })
  readonly integration: string;

  @ApiProperty({ example: 'Linear' })
  readonly name: string;

  @ApiProperty({
    description:
      'The mark of the integration, as a base64 image data URI or an https address. Null where its definition names none',
    example: 'https://example.com/linear.svg',
    nullable: true,
    type: String,
  })
  readonly logo: string | null;

  @ApiProperty({
    description: 'Where the integration is defined',
    example: 'integrations/linear',
  })
  readonly path: string;

  @ApiProperty({
    description:
      'Whether the team is connected to the integration. The integration needs no connection, is disconnected, or is connected.',
    enum: INTEGRATION_CONNECTION_STATUSES,
    example: 'connected',
  })
  readonly connectionStatus: TeamIntegrationDto['connectionStatus'];

  @ApiProperty({
    description:
      'Why the team connection no longer works: it was made through another OAuth client than the definition names now, its token stopped working and did not refresh, or the integration uses a host now that nobody agreed to for the team. Null while it works or where there is none',
    enum: [...CONNECTION_PROBLEMS, null],
    example: 'other-client',
    nullable: true,
  })
  readonly connectionProblem: TeamIntegrationDto['connectionProblem'];

  @ApiProperty({
    description:
      'The hosts the integration uses now that the team account is not allowed for. Nothing is sent there until an admin connects it again',
    example: ['files.example.com'],
    type: String,
    isArray: true,
  })
  readonly newHosts: readonly string[];

  @ApiProperty({
    description:
      'Whose connection its tools act with: the team’s, or that of the person who started the task',
    enum: ACTS_AS,
    example: 'team',
  })
  readonly actsAs: TeamIntegrationDto['actsAs'];

  @ApiProperty({
    description:
      'The account name of the team on the service once connected, where the service gives one',
    example: 'Acme',
    nullable: true,
    type: String,
  })
  readonly linkedAccount: string | null;

  @ApiProperty({
    description:
      'The API spec that its tools are generated from, as last read. Null where it names none',
    type: ApiSpecViewResponseDto,
    nullable: true,
  })
  readonly spec: ApiSpecViewResponseDto | null;

  constructor(integration: TeamIntegrationDto) {
    this.integration = integration.integration;
    this.name = integration.name;
    this.logo = integration.logo;
    this.path = integration.path;
    this.connectionStatus = integration.connectionStatus;
    this.connectionProblem = integration.connectionProblem;
    this.newHosts = integration.newHosts;
    this.actsAs = integration.actsAs;
    this.linkedAccount = integration.linkedAccount;
    this.spec = integration.spec
      ? new ApiSpecViewResponseDto(integration.spec)
      : null;
  }
}

export class ConfigurationResponseDto {
  @ApiProperty({ type: IntegrationViewResponseDto, isArray: true })
  readonly integrations: readonly IntegrationViewResponseDto[];

  constructor(integrations: readonly IntegrationViewResponseDto[]) {
    this.integrations = integrations;
  }
}
