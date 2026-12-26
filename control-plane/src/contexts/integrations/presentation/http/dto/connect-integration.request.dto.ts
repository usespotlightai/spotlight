import { ACTS_AS } from '@integrations/domain/value-objects/acts-as.vo';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AgreedOfferRequestDto {
  @ApiProperty({
    description: 'Each server that gets the token of the connection',
    type: String,
    isArray: true,
    example: ['https://api.linear.app'],
  })
  readonly servers: readonly string[] = [];

  @ApiProperty({ example: 'https://api.linear.app/oauth/token' })
  readonly tokenUrl: string = '';
}

export class ConnectIntegrationRequestDto {
  @ApiPropertyOptional({
    description:
      'Whose connection to make: the team’s, which only an admin makes, or the requester’s own',
    enum: ACTS_AS,
    default: 'team',
  })
  readonly actsAs?: string;

  @ApiPropertyOptional({
    description:
      'Where in the app to return to after the connection, as a path in a workspace’s inbox or settings. For any other value, the app returns to the team’s integrations.',
    example: '/w/acme/inbox/task_1',
  })
  readonly returnTo?: string;

  @ApiPropertyOptional({
    description:
      'What the page showed and the person agreed to, as the connection offer has it. The connection is not begun without it, nor when the integration uses other servers now',
    type: AgreedOfferRequestDto,
  })
  readonly agreed?: AgreedOfferRequestDto;
}
