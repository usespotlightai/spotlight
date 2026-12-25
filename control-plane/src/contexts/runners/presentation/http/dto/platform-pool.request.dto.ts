import { ApiPropertyOptional } from '@nestjs/swagger';

// Give at least one field. A field that is not given stays as it is.
export class SetWorkspacePlatformPoolRequestDto {
  @ApiPropertyOptional({
    example: false,
    description:
      'True to let the platform pool take the work of the workspace that no other pool or host fits, false to disable it for this workspace',
  })
  readonly enabled?: boolean;

  @ApiPropertyOptional({
    example: true,
    description:
      'True to let the platform pool take runs that use secrets: those that egress injects, a Spotlight token, and real values that a harness profile puts in the sandbox. Only the first two need egress. False by default',
  })
  readonly allowsSecrets?: boolean;

  @ApiPropertyOptional({
    example: true,
    description:
      'True to let the platform pool take checks and diffs, which pushes start with no person asking. False by default',
  })
  readonly allowsReviewWork?: boolean;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 1,
    maximum: 10_000,
    example: 5,
    description:
      'The most runs that the platform pool runs at a time for the workspace. More work waits. Null removes the limit. No limit by default',
  })
  readonly maxRuns?: number | null;
}
