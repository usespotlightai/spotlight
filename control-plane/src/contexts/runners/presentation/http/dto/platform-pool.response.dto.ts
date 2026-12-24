import { ApiProperty } from '@nestjs/swagger';

export class WorkspacePlatformPoolResponseDto {
  @ApiProperty({
    example: false,
    description:
      'The platform pool takes work of the workspace that no other pool or host of the workspace fits. It stays so across restarts of Spotlight',
  })
  readonly enabled: boolean;

  @ApiProperty({
    example: false,
    description:
      'The platform pool takes runs that inject secrets or a Spotlight token',
  })
  readonly allowsSecrets: boolean;

  @ApiProperty({
    example: false,
    description: 'The platform pool takes checks and diffs',
  })
  readonly allowsReviewWork: boolean;

  @ApiProperty({
    type: 'integer',
    nullable: true,
    example: 5,
    description:
      'The most runs that the platform pool runs at a time for the workspace, or null with no limit',
  })
  readonly maxRuns: number | null;

  constructor(
    enabled: boolean,
    allowsSecrets: boolean,
    allowsReviewWork: boolean,
    maxRuns: number | null,
  ) {
    this.enabled = enabled;
    this.allowsSecrets = allowsSecrets;
    this.allowsReviewWork = allowsReviewWork;
    this.maxRuns = maxRuns;
  }
}
