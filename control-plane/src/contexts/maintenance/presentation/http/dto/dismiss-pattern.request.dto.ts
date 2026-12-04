import { ApiPropertyOptional } from '@nestjs/swagger';

export class DismissPatternRequestDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'An artefact of the test task mix',
    description: 'Why the person leaves the pattern be, at most 500 characters',
  })
  readonly reason?: string | null;
}
