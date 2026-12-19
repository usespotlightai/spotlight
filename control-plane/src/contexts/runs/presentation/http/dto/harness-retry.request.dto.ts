import { ApiProperty } from '@nestjs/swagger';

export class RetryHeldHarnessesRequestDto {
  @ApiProperty({
    example: 'claude-code',
    description: 'The held harness to try again, as the run’s wait names it',
  })
  readonly harness!: string;
}
