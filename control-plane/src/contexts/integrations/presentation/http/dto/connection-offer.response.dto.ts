import type {
  ConnectionOfferDto,
  OfferedServerDto,
} from '@integrations/application/dto/connection-offer.dto';
import { ApiProperty } from '@nestjs/swagger';

export class OfferedServerResponseDto {
  @ApiProperty({
    description: 'The scheme, host and port of a server that gets the token',
    example: 'https://api.linear.app',
  })
  readonly origin: string;

  @ApiProperty({
    description:
      'Whether the connection there is now was made before the integration used this server',
    example: false,
  })
  readonly added: boolean;

  constructor(server: OfferedServerDto) {
    this.origin = server.origin;
    this.added = server.added;
  }
}

export class ConnectionOfferResponseDto {
  @ApiProperty({ example: 'linear' })
  readonly integration: string;

  @ApiProperty({ example: 'Linear' })
  readonly name: string;

  @ApiProperty({
    description: 'Whose account it connects: the team’s, or the caller’s own',
    enum: ['team', 'person'],
    example: 'person',
  })
  readonly owner: ConnectionOfferDto['owner'];

  @ApiProperty({
    description:
      'Who changed the definition of the integration last. Null where nobody knows',
    example: 'Alice Martin',
    nullable: true,
    type: String,
  })
  readonly changedBy: string | null;

  @ApiProperty({
    example: '2026-10-05T10:00:00.000Z',
    nullable: true,
    type: String,
  })
  readonly changedAt: string | null;

  @ApiProperty({
    description: 'Each server that gets the token of the connection',
    type: OfferedServerResponseDto,
    isArray: true,
  })
  readonly servers: readonly OfferedServerResponseDto[];

  @ApiProperty({
    description: 'Where the person signs in',
    example: 'https://linear.app/oauth/authorize',
  })
  readonly authorizeUrl: string;

  @ApiProperty({
    description: 'The address that gives the token and refreshes it',
    example: 'https://api.linear.app/oauth/token',
  })
  readonly tokenUrl: string;

  @ApiProperty({
    description:
      'Whether the connection there is now was made before the integration used this address',
    example: false,
  })
  readonly tokenUrlAdded: boolean;

  @ApiProperty({ type: String, isArray: true, example: ['read', 'write'] })
  readonly scopes: readonly string[];

  constructor(offer: ConnectionOfferDto) {
    this.integration = offer.integration;
    this.name = offer.name;
    this.owner = offer.owner;
    this.changedBy = offer.changedBy;
    this.changedAt = offer.changedAt?.toISOString() ?? null;
    this.servers = offer.servers.map(
      (each) => new OfferedServerResponseDto(each),
    );
    this.authorizeUrl = offer.authorizeUrl;
    this.tokenUrl = offer.tokenUrl;
    this.tokenUrlAdded = offer.tokenUrlAdded;
    this.scopes = offer.scopes;
  }
}
