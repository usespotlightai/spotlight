import { ApiProperty } from '@nestjs/swagger';
import {
  LONGEST_PAGE,
  PAGE_LIMIT,
} from '@shared-kernel/application/dto/page.dto';

export const SAVES = ['none', 'clear', 'all'] as const;

export class RepairSendBacksRequestDto {
  @ApiProperty({
    type: String,
    required: false,
    description:
      'The `next` cursor of the call before. Without it, the call starts at the first task',
  })
  readonly after?: string;

  @ApiProperty({
    type: Number,
    required: false,
    example: PAGE_LIMIT,
    description: `At most this many tasks that were sent back in one call, ${PAGE_LIMIT} by default, up to ${LONGEST_PAGE}`,
  })
  readonly limit?: number;

  @ApiProperty({
    enum: SAVES,
    required: false,
    example: 'none',
    description:
      'Which corrections to save: `none` only tells them, `clear` saves those in `corrected`, and `all` saves those in `unclear` too. `none` by default',
  })
  readonly save?: (typeof SAVES)[number];
}
