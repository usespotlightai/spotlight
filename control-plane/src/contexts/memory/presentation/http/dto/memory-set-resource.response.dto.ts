import type {
  MemorySetCheckDto,
  MemorySetResourceDto,
  MemorySetSourceDto,
} from '@memory/application/dto/memory-set-resource.dto';
import { ApiProperty } from '@nestjs/swagger';
import { FieldErrorResponseDto } from '@platform/http/dto/problem.response.dto';
import { ResourceResponseDto } from '@platform/http/dto/resource.response.dto';
import { fieldErrorOf } from '@platform/http/resources/problem.exception';

export class MemorySetSourceResponseDto {
  @ApiProperty({
    example: 'acme/handbook',
    description: 'The repository the files come from, as owner/name',
  })
  readonly repository: string;

  @ApiProperty({
    example: 'memory/core/delivery',
    description:
      'The folder in it that holds the files, from the repository root',
  })
  readonly path: string;

  constructor(source: MemorySetSourceDto) {
    this.repository = source.repository;
    this.path = source.path;
  }
}

export class MemorySetResourceResponseDto extends ResourceResponseDto {
  @ApiProperty({
    example: '9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84',
    description: 'The team it belongs to',
  })
  readonly teamId: string;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'delivery',
    description:
      'The key of the line its memories apply to; null for the whole team. Immutable: changing it means replacing the memory set',
  })
  readonly line: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'implementation',
    description:
      'The key of the station of that line its memories apply to; null for the whole line. Immutable',
  })
  readonly station: string | null;

  @ApiProperty({
    type: MemorySetSourceResponseDto,
    nullable: true,
    description:
      'The folder the files are sent from. When it holds exactly these files at the head of its default branch, Spotlight proposes new memories there in pull requests',
  })
  readonly source: MemorySetSourceResponseDto | null;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    example: {
      'upload-retries':
        '---\nrepository: acme/api\npaths:\n  - src/uploads\n---\nUploads retry in the request, not from a queue.\n',
    },
    description:
      'Each memory file by its name: optional frontmatter that names a repository and paths, then the memory',
  })
  readonly files: Readonly<Record<string, string>>;

  @ApiProperty({
    description:
      'Whether the source folder matches the files byte for byte, so Spotlight can propose memories there; not settable',
  })
  readonly writable: boolean;

  constructor(set: MemorySetResourceDto) {
    super(set);
    this.teamId = set.teamId;
    this.line = set.line;
    this.station = set.station;
    this.source = set.source
      ? new MemorySetSourceResponseDto(set.source)
      : null;
    this.files = set.files;
    this.writable = set.writable;
  }
}

export class MemorySetCheckResponseDto {
  @ApiProperty({
    type: FieldErrorResponseDto,
    isArray: true,
    description: 'What an apply would refuse',
  })
  readonly problems: readonly FieldErrorResponseDto[];

  @ApiProperty({
    type: FieldErrorResponseDto,
    isArray: true,
    description: 'What an apply would take, but warn about',
  })
  readonly warnings: readonly FieldErrorResponseDto[];

  constructor(check: MemorySetCheckDto) {
    this.problems = check.problems.map(fieldErrorOf);
    this.warnings = check.warnings.map(fieldErrorOf);
  }
}
