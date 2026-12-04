import { ApiProperty } from '@nestjs/swagger';

export class ListeningPortRequestDto {
  @ApiProperty({ example: 5173, description: 'The TCP port that listens' })
  readonly port!: number;

  @ApiProperty({
    example: '127.0.0.1',
    description: 'The address it listens on inside the sandbox',
  })
  readonly address!: string;

  @ApiProperty({ example: 'node', description: 'The name of the process' })
  readonly process!: string;

  @ApiProperty({
    type: [String],
    example: ['node', 'node_modules/.bin/vite'],
    description: 'The arguments the process started with',
  })
  readonly command!: string[];

  @ApiProperty({
    example: '/workspace/app',
    description: 'The working directory of the process',
  })
  readonly cwd!: string;
}

export class SandboxPortsRequestDto {
  @ApiProperty({
    type: [ListeningPortRequestDto],
    description:
      'Every port that a process of the agent user listens on now, in full: a port left out is closed',
  })
  readonly ports!: ListeningPortRequestDto[];
}
