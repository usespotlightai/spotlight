import type { RunMemoriesDto } from '@memory/application/dto/memory-review.dto';
import { ProposedMemoryResponseDto } from '@memory/presentation/http/dto/memory-review.response.dto';
import { MemoryResponseDto } from '@memory/presentation/http/dto/memory.response.dto';
import { ApiProperty } from '@nestjs/swagger';

export class RunMemoriesResponseDto {
  @ApiProperty({
    type: MemoryResponseDto,
    isArray: true,
    description: 'What the run was briefed with, in the order of the briefing',
  })
  readonly briefed: readonly MemoryResponseDto[];

  @ApiProperty({
    type: MemoryResponseDto,
    isArray: true,
    description:
      'What applied to the run but was left out of its briefing by the cap, the nearest first',
  })
  readonly omitted: readonly MemoryResponseDto[];

  @ApiProperty({
    type: MemoryResponseDto,
    isArray: true,
    description:
      'What the run looked up with spotlight recall, read from the memory folder in its working copy, or was given when it touched a path a memory is about',
  })
  readonly recalled: readonly MemoryResponseDto[];

  @ApiProperty({
    type: ProposedMemoryResponseDto,
    isArray: true,
    description: 'What the run proposed to remember or forget',
  })
  readonly proposed: readonly ProposedMemoryResponseDto[];

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'request_8f2c',
    description:
      'The inbox item that shows what the run proposed; null where it proposed nothing',
  })
  readonly reviewItemId: string | null;

  constructor(memories: RunMemoriesDto) {
    this.briefed = memories.briefed.map((each) => new MemoryResponseDto(each));
    this.omitted = memories.omitted.map((each) => new MemoryResponseDto(each));
    this.recalled = memories.recalled.map(
      (each) => new MemoryResponseDto(each),
    );
    this.proposed = memories.proposed.map(
      (each) => new ProposedMemoryResponseDto(each),
    );
    this.reviewItemId = memories.reviewItemId;
  }
}
