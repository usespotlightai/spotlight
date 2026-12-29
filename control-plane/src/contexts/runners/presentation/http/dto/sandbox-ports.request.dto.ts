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
    description:
      'The arguments the process started with. A command longer than 16384 characters keeps no arguments, only a digest that tells it from another.',
  })
  readonly command!: string[];

  @ApiProperty({
    example: '/workspace/app',
    description: 'The working directory of the process',
  })
  readonly cwd!: string;

  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    example: 'Vite App',
    description:
      'The <title> of the HTML page the server serves at /, at most 120 characters',
  })
  readonly title?: string | null;
}

export class SandboxPortsRequestDto {
  @ApiProperty({
    type: [ListeningPortRequestDto],
    description:
      'Every port that a process of the agent user listens on now, in full: a port left out is closed',
  })
  readonly ports!: ListeningPortRequestDto[];
}

export class KeptServerRequestDto extends ListeningPortRequestDto {
  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    example: 'Web app',
    description: 'What the agent called the server, at most 60 characters',
  })
  readonly label?: string | null;
}

export class SandboxServersRequestDto {
  @ApiProperty({
    type: [KeptServerRequestDto],
    description:
      'Every server the sandbox keeps, the most recently kept first. A server of this sandbox that is left out stays kept. A server that another sandbox of the same task or chat kept goes.',
  })
  readonly servers!: KeptServerRequestDto[];
}
