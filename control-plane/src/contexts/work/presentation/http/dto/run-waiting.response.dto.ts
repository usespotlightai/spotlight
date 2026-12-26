import { ApiProperty } from '@nestjs/swagger';
import {
  RUN_WAIT_REASON_NAMES,
  type RunWaitingDto,
} from '@work/application/dto/run-waiting.dto';

export class QuietHostsResponseDto {
  @ApiProperty({
    type: String,
    isArray: true,
    example: ['dev-host'],
    description:
      'The hosts that could take it, none of which reports in; empty when none is left',
  })
  readonly hosts: readonly string[];

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-11-27T20:00:00.000Z',
    description:
      'When Spotlight last heard from one of them; null when none is left to hear from',
  })
  readonly since: string | null;

  constructor(hosts: readonly string[], since: string | null) {
    this.hosts = hosts;
    this.since = since;
  }
}

export class RunWaitingResponseDto {
  @ApiProperty({
    enum: RUN_WAIT_REASON_NAMES,
    example: 'no-pool-has-room',
    description:
      'Why Spotlight starts no runner for it: the hosts of a pull pool or a trust take it (hosts-pull), only such hosts take it and none of them reports in (hosts-offline), only such hosts take it and none of those online can start its image (image-unavailable), it names no image and none of those online has a default image ready (no-default-image), only such hosts take it and none of those online that can start its image has its harness in it (harness-unavailable), the pools that fit it run all the runs they can or answered that they are full, or not ready for its image, for now (no-pool-has-room), only the platform pool could take it and the operator does not let it (platform-pool-not-allowed), only the platform pool could take it and the operator disabled that pool for the workspace (platform-pool-disabled), a pool or host fits it but keeps working copies in another store than the run needs (no-pool-keeps-its-working-copies), or no pool fits it (no-pool-matches), its model account is held at a usage limit (usage-limit), or its model provider rejected the runner’s credential (rejected-credential)',
  })
  readonly reason: string;

  @ApiProperty({
    example: '2026-08-28T16:32:47.877Z',
    description:
      'When Spotlight first saw this reason since the run was last queued',
  })
  readonly since: string;

  @ApiProperty({
    type: QuietHostsResponseDto,
    nullable: true,
    description: 'The offline hosts it waits for; set for hosts-offline',
  })
  readonly quiet: QuietHostsResponseDto | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'ghcr.io/acme/runner:main',
    description:
      'The image that no online host can start; set for image-unavailable',
  })
  readonly image: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-12-10T14:20:00.000Z',
    description:
      'When the usage limit resets, or the run may start to see whether the credential works again; set for usage-limit and rejected-credential',
  })
  readonly until: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'claude-code',
    description:
      'The held harness, which a retry lets start its next run, for usage-limit and rejected-credential; the harness that no online host has in the run’s image, for harness-unavailable',
  })
  readonly harness: string | null;

  constructor(
    reason: string,
    since: string,
    quiet: QuietHostsResponseDto | null,
    image: string | null,
    until: string | null,
    harness: string | null,
  ) {
    this.reason = reason;
    this.since = since;
    this.quiet = quiet;
    this.image = image;
    this.until = until;
    this.harness = harness;
  }

  static of(dto: RunWaitingDto | null): RunWaitingResponseDto | null {
    return dto
      ? new RunWaitingResponseDto(
          dto.reason,
          dto.since,
          dto.quiet &&
            new QuietHostsResponseDto(dto.quiet.hosts, dto.quiet.since),
          dto.image,
          dto.until,
          dto.harness,
        )
      : null;
  }
}
