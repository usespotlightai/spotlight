import { ApiProperty } from '@nestjs/swagger';
import type { EndedPlatformRunnerDto } from '@runners/application/dto/ended-platform-runner.dto';
import type { Page } from '@shared-kernel/application/dto/page.dto';

export class EndedPlatformRunnerResponseDto {
  @ApiProperty({
    example: '0d6f1c1e-4b57-4c0e-9a55-6d2f8f3f1a10',
    description: 'The runnerId of its runners.runner-ended.v1 event',
  })
  readonly runnerId: string;

  @ApiProperty({ example: '5b1e9d2c-7a43-4f8e-b6c0-3d9a8e1f2b57' })
  readonly workspaceId: string;

  @ApiProperty({ example: '2026-12-22T09:00:00.000Z' })
  readonly startedAt: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-12-22T09:00:12.000Z',
    description: 'When it claimed work, or null when it claimed none',
  })
  readonly claimedAt: string | null;

  @ApiProperty({
    example: '2026-12-22T09:14:30.000Z',
    description:
      'The endedAt of its event: when it ended, or, for a runner that stopped sending heartbeats, when Spotlight last heard from it',
  })
  readonly endedAt: string;

  constructor(runner: EndedPlatformRunnerDto) {
    this.runnerId = runner.runnerId;
    this.workspaceId = runner.workspaceId;
    this.startedAt = runner.startedAt;
    this.claimedAt = runner.claimedAt;
    this.endedAt = runner.endedAt;
  }
}

export class EndedPlatformRunnerPageResponseDto {
  @ApiProperty({
    type: EndedPlatformRunnerResponseDto,
    isArray: true,
    description: 'In the order they ended',
  })
  readonly items: readonly EndedPlatformRunnerResponseDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Pass as `after` to read the next page; null on the last',
  })
  readonly next: string | null;

  constructor(page: Page<EndedPlatformRunnerDto>) {
    this.items = page.items.map(
      (each) => new EndedPlatformRunnerResponseDto(each),
    );
    this.next = page.next;
  }
}
