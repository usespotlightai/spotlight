import type {
  NotebookDto,
  NotebookRevisionDto,
} from '@agents/application/dto/notebook.dto';
import { NOTEBOOK_AUTHORS } from '@agents/domain/value-objects/notebook-author.vo';
import { ApiProperty } from '@nestjs/swagger';

export class NotebookAuthorResponseDto {
  @ApiProperty({ enum: NOTEBOOK_AUTHORS, example: 'run' })
  readonly kind: NotebookRevisionDto['by']['kind'];

  @ApiProperty({
    example: '3f8a1c6e-5d27-4b9a-8e40-7c1d2f6b9a35',
    description: 'The run of the agent, or the person',
  })
  readonly id: string;

  constructor(by: NotebookRevisionDto['by']) {
    this.kind = by.kind;
    this.id = by.id;
  }
}

export class NotebookRevisionResponseDto {
  @ApiProperty({ example: 7 })
  readonly revision: number;

  @ApiProperty({ type: NotebookAuthorResponseDto })
  readonly by: NotebookAuthorResponseDto;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly at: Date;

  constructor(written: NotebookRevisionDto) {
    this.revision = written.revision;
    this.by = new NotebookAuthorResponseDto(written.by);
    this.at = written.at;
  }
}

export class NotebookResponseDto {
  @ApiProperty({ example: 7, description: '0 before anybody wrote in it' })
  readonly revision: number;

  @ApiProperty({
    example: 'The billing tests are slow on Mondays.',
    description: 'Markdown',
  })
  readonly body: string;

  @ApiProperty({ type: NotebookAuthorResponseDto, nullable: true })
  readonly by: NotebookAuthorResponseDto | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  readonly at: Date | null;

  constructor(notebook: NotebookDto) {
    this.revision = notebook.revision;
    this.body = notebook.body;
    this.by =
      notebook.written && new NotebookAuthorResponseDto(notebook.written.by);
    this.at = notebook.written?.at ?? null;
  }
}
