import type { RunDigestsRebuildDto } from '@maintenance/application/dto/maintenance.dto';
import { ApiProperty } from '@nestjs/swagger';

export class RebuildRunDigestsResponseDto {
  @ApiProperty({
    example: 50,
    description:
      'How many run attempts with recorded usage this call read, task runs or not',
  })
  readonly read: number;

  @ApiProperty({
    example: 12,
    description:
      'How many task run attempts it digested now from a readable journal. An attempt whose digest did not change is not counted',
  })
  readonly digested: number;

  @ApiProperty({
    example: 1,
    description:
      'How many task run attempts it digested now as unreadable, as their journal cannot be read. An attempt that was unreadable already is not counted. Usage patterns count them as not failing',
  })
  readonly unreadable: number;

  @ApiProperty({
    example: 0,
    description:
      'How many task run attempts it digested now as undigestible, as their journal can be read but not digested. An attempt that was undigestible already is not counted. Spotlight logs and reports each of them, and usage patterns count them as not failing',
  })
  readonly undigestible: number;

  @ApiProperty({
    example: 0,
    description:
      'How many task run attempts it passed over, as their digest could not be made or saved. Spotlight logs and reports each of them. Following `next` does not try them again: call again from the start, or leave it to Spotlight, which tries them at its next start',
  })
  readonly failed: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Pass as `after` to digest the next run attempts; null after the last',
  })
  readonly next: string | null;

  constructor(from: RunDigestsRebuildDto) {
    this.read = from.read;
    this.digested = from.digested;
    this.unreadable = from.unreadable;
    this.undigestible = from.undigestible;
    this.failed = from.failed;
    this.next = from.next;
  }
}
