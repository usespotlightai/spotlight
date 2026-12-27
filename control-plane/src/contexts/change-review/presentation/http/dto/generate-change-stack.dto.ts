import { ApiProperty } from '@nestjs/swagger';

export class GenerateChangeStackRequestDto {
  @ApiProperty({ description: 'The attempt of the run that made the changes' })
  readonly attempt!: number;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The changes, as the output of git diff. Null when they are too large to hand over.',
  })
  readonly diff!: string | null;

  @ApiProperty({
    nullable: true,
    description: 'Which checkout the changes are from',
  })
  readonly repository!: string | null;

  @ApiProperty({
    nullable: true,
    description: 'The commit of the checkout when the run began',
  })
  readonly base!: string | null;

  @ApiProperty({
    required: false,
    type: [String],
    description:
      'The stand-ins that took the place of secret values in the diff. Left out when there are none.',
  })
  readonly redacted?: readonly string[];
}
