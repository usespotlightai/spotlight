import { ApiProperty } from '@nestjs/swagger';
import { BASE_BUILD_LIMITS } from '@runners/application/contracts/base-build-limits.contract';
import type {
  BaseBuildDto,
  BaseBuildStateDto,
} from '@runs/application/dto/base-build.dto';

export class BaseTimingsResponseDto {
  @ApiProperty({
    type: Number,
    nullable: true,
    example: 1200,
    description: 'Milliseconds to open the working copy',
  })
  readonly openMs: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 723_000,
    description:
      'Milliseconds from the sandbox start until the runner exited, with the repositories cloned and set up',
  })
  readonly warmMs: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 241_000,
    description: 'Milliseconds to snapshot the working copy',
  })
  readonly snapshotMs: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 2000,
    description: 'Milliseconds to close the working copy',
  })
  readonly closeMs: number | null;

  constructor(timings: BaseBuildDto['timings']) {
    this.openMs = timings.open;
    this.warmMs = timings.warm;
    this.snapshotMs = timings.snapshot;
    this.closeMs = timings.close;
  }
}

export class BaseBuildResponseDto {
  @ApiProperty({
    example: '0b6f4f62-3a8e-4c38-9d0e-6a2f6f1c7d21',
    description: 'The build, which is also the sandbox that builds it',
  })
  readonly id: string;

  @ApiProperty({ example: 'base-v1' })
  readonly name: string;

  @ApiProperty({ type: String, nullable: true, example: 'base-v0' })
  readonly from: string | null;

  @ApiProperty({
    enum: ['building', 'built', 'failed'],
    example: 'building',
    description: `A build fails when no host of the pool or trust takes it within ${BASE_BUILD_LIMITS.claimWindow}, or when no host reports it within ${BASE_BUILD_LIMITS.reportWindow} of taking it`,
  })
  readonly state: BaseBuildStateDto;

  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description: 'Why the build failed',
  })
  readonly error: string | null;

  @ApiProperty({ type: BaseTimingsResponseDto })
  readonly timings: BaseTimingsResponseDto;

  constructor(build: BaseBuildDto) {
    this.id = build.id;
    this.name = build.name;
    this.from = build.from;
    this.state = build.state;
    this.error = build.error;
    this.timings = new BaseTimingsResponseDto(build.timings);
  }
}
