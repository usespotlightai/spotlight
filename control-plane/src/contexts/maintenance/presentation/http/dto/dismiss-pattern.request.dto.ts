import { MAX_DISMISSAL_REASON } from '@maintenance/domain/aggregates/pattern.aggregate';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class DismissPatternRequestDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_DISMISSAL_REASON,
    example: 'An artefact of the test task mix',
    description: 'Why the person leaves the pattern be',
  })
  readonly reason?: string | null;
}
