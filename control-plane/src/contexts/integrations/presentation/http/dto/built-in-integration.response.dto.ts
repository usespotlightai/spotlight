import type { BuiltInIntegrationDto } from '@integrations/application/dto/built-in-integration.dto';
import { ApiProperty } from '@nestjs/swagger';

export class BuiltInIntegrationResponseDto {
  @ApiProperty({ example: 'linear' })
  readonly integration: string;

  @ApiProperty({ example: 'Linear' })
  readonly name: string;

  @ApiProperty({
    description: 'Whether the team has an integration of this name already',
  })
  readonly added: boolean;

  constructor(listed: BuiltInIntegrationDto) {
    this.integration = listed.integration;
    this.name = listed.name;
    this.added = listed.added;
  }
}
