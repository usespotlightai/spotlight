import { ApiPropertyOptional } from '@nestjs/swagger';

export class DismissProposalRequestDto {
  @ApiPropertyOptional({
    maxLength: 500,
    description:
      'Why. Agents read it before they propose something similar again',
    example: 'Too risky before the release',
  })
  readonly because?: string;
}
