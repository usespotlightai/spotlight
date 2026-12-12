import type { TeamMemorySetDto } from '@memory/application/dto/team-memory-set.dto';
import { MemorySetSourceResponseDto } from '@memory/presentation/http/dto/memory-set-resource.response.dto';
import { ApiProperty } from '@nestjs/swagger';
import { FieldErrorResponseDto } from '@platform/http/dto/problem.response.dto';
import { fieldErrorOf } from '@platform/http/resources/problem.exception';

export class TeamMemorySetResponseDto {
  @ApiProperty({ example: '7e4b1a9d-2c5f-4d3e-8b6a-0f9c2d7e5a18' })
  readonly setId: string;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'delivery',
    description:
      'The key of the line its memories apply to; null for the whole team',
  })
  readonly line: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'implementation',
    description:
      'The key of the station of that line its memories apply to; null for the whole line',
  })
  readonly station: string | null;

  @ApiProperty({
    type: MemorySetSourceResponseDto,
    nullable: true,
    description: 'The folder its files are sent from; null when it names none',
  })
  readonly source: MemorySetSourceResponseDto | null;

  @ApiProperty({
    description:
      'Whether the source folder matches the files byte for byte, so Spotlight can propose memories there',
  })
  readonly writable: boolean;

  @ApiProperty({
    type: FieldErrorResponseDto,
    isArray: true,
    description:
      'What is wrong with it now, such as a line that no longer exists or a folder Spotlight cannot write to',
  })
  readonly warnings: readonly FieldErrorResponseDto[];

  constructor(set: TeamMemorySetDto) {
    this.setId = set.setId;
    this.line = set.line;
    this.station = set.station;
    this.source = set.source
      ? new MemorySetSourceResponseDto(set.source)
      : null;
    this.writable = set.writable;
    this.warnings = set.warnings.map(fieldErrorOf);
  }
}
