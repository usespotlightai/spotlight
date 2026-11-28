import { ApiProperty } from '@nestjs/swagger';
import type { RunUsageAnnouncementDto } from '@runs/application/dto/run-usage-announcement.dto';

export class AnnounceRunUsageResponseDto {
  @ApiProperty({
    example: 12,
    description: 'How many runs this call announced the usage of again',
  })
  readonly announced: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Pass as `after`, with the same since, to announce the next runs; null after the last',
  })
  readonly next: string | null;

  constructor(from: RunUsageAnnouncementDto) {
    this.announced = from.announced;
    this.next = from.next;
  }
}
