import { ApiProperty } from '@nestjs/swagger';

export class StartServerRequestDto {
  @ApiProperty({
    example: '4f1d2b9e-7c3a-4e8b-a6d5-0b9c8e7f6a51',
    description: 'The task whose sandbox kept the server',
  })
  readonly task!: string;

  @ApiProperty({
    example: 5173,
    description: 'The port the kept server listened on',
  })
  readonly port!: number;
}
