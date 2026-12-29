import type {
  RepairedSendBackDto,
  SendBacksRepairDto,
} from '@insights/application/dto/send-backs-repair.dto';
import { ApiProperty } from '@nestjs/swagger';

export class RepairedSendBackResponseDto {
  @ApiProperty({ type: String, description: 'The task that was sent back' })
  readonly taskId: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'When the person sent it back',
  })
  readonly at: string;

  @ApiProperty({
    type: [String],
    description: 'The runs the send-back counted for; empty when it was lost',
  })
  readonly from: readonly string[];

  @ApiProperty({ type: String, description: 'The run it sent back' })
  readonly to: string;

  constructor(from: RepairedSendBackDto) {
    this.taskId = from.taskId;
    this.at = from.at.toISOString();
    this.from = from.from;
    this.to = from.to;
  }
}

export class RepairSendBacksResponseDto {
  @ApiProperty({
    example: 50,
    description: 'How many tasks that were sent back this call read',
  })
  readonly read: number;

  @ApiProperty({
    type: [RepairedSendBackResponseDto],
    description: 'The send-backs that counted for the wrong run, or for none',
  })
  readonly corrected: readonly RepairedSendBackResponseDto[];

  @ApiProperty({
    type: [RepairedSendBackResponseDto],
    description:
      'The send-backs that look wrong, but may count for another run because the person messaged that run by name',
  })
  readonly unclear: readonly RepairedSendBackResponseDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Pass as `after` to read the next tasks; null after the last',
  })
  readonly next: string | null;

  constructor(from: SendBacksRepairDto) {
    this.read = from.read;
    this.corrected = from.corrected.map(
      (each) => new RepairedSendBackResponseDto(each),
    );
    this.unclear = from.unclear.map(
      (each) => new RepairedSendBackResponseDto(each),
    );
    this.next = from.next;
  }
}
