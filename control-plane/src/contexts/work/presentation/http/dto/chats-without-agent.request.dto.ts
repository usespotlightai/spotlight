import { ApiProperty } from '@nestjs/swagger';
import {
  LONGEST_PAGE,
  PAGE_LIMIT,
} from '@shared-kernel/application/dto/page.dto';

export class DeleteChatsWithoutAgentRequestDto {
  @ApiProperty({
    type: String,
    required: false,
    description:
      'The `next` cursor of the call before. Without it, the call starts at the first chat',
  })
  readonly after?: string;

  @ApiProperty({
    type: Number,
    required: false,
    example: PAGE_LIMIT,
    description: `At most this many chats in one call, ${PAGE_LIMIT} by default, up to ${LONGEST_PAGE}`,
  })
  readonly limit?: number;

  @ApiProperty({
    type: Boolean,
    required: false,
    example: false,
    description:
      'Whether to delete the chats. Without it, the call only counts them. You can’t undo this',
  })
  readonly delete?: boolean;
}
