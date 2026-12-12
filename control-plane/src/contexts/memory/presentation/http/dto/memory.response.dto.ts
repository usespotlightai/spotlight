import {
  MEMORY_SCOPE_NAMES,
  type MemoryDto,
  type MemoryFilePlaceDto,
} from '@memory/application/dto/memory.dto';
import { ApiProperty } from '@nestjs/swagger';

export class MemoryFilePlaceResponseDto {
  @ApiProperty({
    example: 'acme/handbook',
    description: 'The repository of the folder its memory set sends it from',
  })
  readonly repository: string;

  @ApiProperty({
    example: 'memory/core/delivery/upload-retries.md',
    description: 'The path of the file, from the repository root',
  })
  readonly path: string;

  constructor(place: MemoryFilePlaceDto) {
    this.repository = place.repository;
    this.path = place.path;
  }
}

export class MemoryResponseDto {
  @ApiProperty({
    example: '3f9a1c2e-5b7d-4e8a-9c1f-2d6b8e0a4c73',
    description:
      'The revision of the memory file: a new one each time an apply changes its text',
  })
  readonly revisionId: string;

  @ApiProperty({
    example: '7e4b1a9d-2c5f-4d3e-8b6a-0f9c2d7e5a18',
    description: 'The memory set that sent it',
  })
  readonly setId: string;

  @ApiProperty({
    example: 'delivery/upload-retries',
    description: 'Its line and station when it has them, then its name',
  })
  readonly key: string;

  @ApiProperty({ example: 'Uploads retry in the request, not from a queue.' })
  readonly body: string;

  @ApiProperty({
    example:
      '---\nrepository: acme/api\n---\nUploads retry in the request, not from a queue.\n',
    description: 'The file’s text, frontmatter and all, byte for byte',
  })
  readonly content: string;

  @ApiProperty({ enum: MEMORY_SCOPE_NAMES, example: 'line' })
  readonly scope: string;

  @ApiProperty({ nullable: true, type: String, example: 'acme/api' })
  readonly repository: string | null;

  @ApiProperty({ type: [String], example: ['src/uploads'] })
  readonly paths: string[];

  @ApiProperty({
    type: MemoryFilePlaceResponseDto,
    nullable: true,
    description:
      'Its file in the source folder of its memory set; null when the set names no source folder or the memory no longer stands',
  })
  readonly file: MemoryFilePlaceResponseDto | null;

  @ApiProperty({
    description:
      'Whether the source folder of its memory set matches the set byte for byte, so Spotlight can propose changes there',
  })
  readonly writable: boolean;

  @ApiProperty({
    example: '2026-12-01T09:00:00.000Z',
    description: 'When the apply that brought in this revision ran',
  })
  readonly stoodFrom: string;

  @ApiProperty({
    nullable: true,
    type: String,
    example: null,
    description: 'When an apply changed or removed it; null while it stands',
  })
  readonly stoodUntil: string | null;

  @ApiProperty({
    example: 4,
    description: 'How many runs were briefed with it, read it or recalled it',
  })
  readonly runs: number;

  constructor(memory: MemoryDto) {
    this.revisionId = memory.revisionId;
    this.setId = memory.setId;
    this.key = memory.key;
    this.body = memory.body;
    this.content = memory.content;
    this.scope = memory.scope;
    this.repository = memory.repository;
    this.paths = [...memory.paths];
    this.file = memory.file
      ? new MemoryFilePlaceResponseDto(memory.file)
      : null;
    this.writable = memory.writable;
    this.stoodFrom = memory.stoodFrom;
    this.stoodUntil = memory.stoodUntil;
    this.runs = memory.runs;
  }
}
