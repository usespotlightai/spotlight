import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BASE_BUILD_LIMITS } from '@runners/application/contracts/base-build-limits.contract';

export class BuildBaseRequestDto {
  @ApiProperty({
    example: 'acme/delivery',
    description:
      'The line, as team key and line key, whose repositories the base checks out and sets up',
  })
  readonly line!: string;

  @ApiProperty({
    example: 'base-v1',
    description:
      'The name of the snapshot to make in the store of the pool or trust: 1 to 128 letters, digits, dots, dashes or underscores, starting with a letter or digit, and not starting with spotlight-',
  })
  readonly name!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'base-v0',
    description:
      'The snapshot to open the working copy from, such as the base this one replaces. Null or left out to start from an empty working copy',
  })
  readonly from?: string | null;
}

export class BaseTimingsRequestDto {
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 1200,
    description: 'Milliseconds to open the working copy',
  })
  readonly openMs?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 723_000,
    description:
      'Milliseconds from the sandbox start until the runner exited, with the repositories cloned and set up',
  })
  readonly warmMs?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 241_000,
    description: 'Milliseconds to snapshot the working copy',
  })
  readonly snapshotMs?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 2000,
    description: 'Milliseconds to close the working copy',
  })
  readonly closeMs?: number | null;
}

export class ReportBaseBuildRequestDto {
  @ApiProperty({
    example: 'K7Q2M4ZC3VYH6N5RB8WX1TDJ9P',
    description:
      'The host reporting, as it names itself in its heartbeat. Spotlight takes the report only when it names the host the build is placed on, and the credential is of that pool or trust',
  })
  readonly host!: string;

  @ApiProperty({
    enum: ['built', 'failed'],
    example: 'built',
    description: 'Whether the host made the snapshot',
  })
  readonly outcome!: 'built' | 'failed';

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'The setup of spotlight exited with code 1.',
    description: `Why the build failed. Only with failed. Spotlight keeps at most ${BASE_BUILD_LIMITS.maxErrorLength} characters and cuts a longer error`,
  })
  readonly error?: string | null;

  @ApiPropertyOptional({ type: BaseTimingsRequestDto })
  readonly timings?: BaseTimingsRequestDto;
}
