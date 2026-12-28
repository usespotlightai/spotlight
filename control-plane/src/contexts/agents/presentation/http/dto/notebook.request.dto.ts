import { ApiProperty } from '@nestjs/swagger';

const BASE = {
  example: 7,
  description: 'The newest revision that the caller read, or 0 for none',
};

export class ReviseNotebookRequestDto {
  @ApiProperty(BASE)
  readonly base!: number;

  @ApiProperty({
    example: 'The billing tests are slow on Mondays.',
    maxLength: 8_000,
  })
  readonly body!: string;
}

export class RestoreNotebookRequestDto {
  @ApiProperty(BASE)
  readonly base!: number;
}
