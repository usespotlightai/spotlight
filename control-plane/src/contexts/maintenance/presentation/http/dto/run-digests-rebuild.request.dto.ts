import { ApiProperty } from '@nestjs/swagger';
import {
  LONGEST_PAGE,
  PAGE_LIMIT,
} from '@shared-kernel/application/dto/page.dto';

export class RebuildRunDigestsRequestDto {
  @ApiProperty({
    type: String,
    required: false,
    description:
      'The `next` cursor of the call before. Without it, the call starts at the first run attempt recorded in the last 30 days',
  })
  readonly after?: string;

  @ApiProperty({
    type: Number,
    required: false,
    example: PAGE_LIMIT,
    description: `At most this many run attempts in one call, ${PAGE_LIMIT} by default, up to ${LONGEST_PAGE}`,
  })
  readonly limit?: number;
}
