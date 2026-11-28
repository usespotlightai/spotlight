import { ApiProperty } from '@nestjs/swagger';
import {
  LONGEST_PAGE,
  PAGE_LIMIT,
} from '@shared-kernel/application/dto/page.dto';

export class AnnounceRunUsageRequestDto {
  @ApiProperty({
    type: String,
    example: '2026-11-28T09:00:00Z',
    description:
      'Announce the usage of the ended runs whose usage Spotlight recorded at or after this time, as an ISO 8601 time',
  })
  readonly since!: string;

  @ApiProperty({
    type: String,
    required: false,
    description:
      'The `next` cursor of the call before, with the same since. Without it, the call starts at the first run',
  })
  readonly after?: string;

  @ApiProperty({
    type: Number,
    required: false,
    example: PAGE_LIMIT,
    description: `At most this many runs in one call, ${PAGE_LIMIT} by default, up to ${LONGEST_PAGE}`,
  })
  readonly limit?: number;
}
