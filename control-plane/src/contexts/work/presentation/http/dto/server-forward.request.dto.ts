import { ApiProperty } from '@nestjs/swagger';

export class ForwardServerRequestDto {
  @ApiProperty({
    example: '4f1d2b9e-7c3a-4e8b-a6d5-0b9c8e7f6a51',
    description: 'The task whose sandbox runs the server',
  })
  readonly task!: string;

  @ApiProperty({
    example: 5173,
    description: 'The port the server listens on in the sandbox',
  })
  readonly port!: number;
}
