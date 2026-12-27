import { ApiProperty } from '@nestjs/swagger';
import type { KeptServerDto } from '@runners/application/dto/kept-server.dto';

export class KeptServerResponseDto {
  @ApiProperty({ example: 5173, description: 'The TCP port it listened on' })
  readonly port: number;

  @ApiProperty({
    example: '127.0.0.1',
    description: 'The address it listened on inside the sandbox',
  })
  readonly address: string;

  @ApiProperty({ example: 'node', description: 'The name of the process' })
  readonly process: string;

  @ApiProperty({
    type: [String],
    example: ['node', 'node_modules/.bin/vite'],
    description:
      'The arguments the process started with, or none when they were longer than 16384 characters together',
  })
  readonly command: string[];

  @ApiProperty({
    example: '/workspace/app',
    description: 'The working directory of the process',
  })
  readonly cwd: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Vite App',
    description: 'The <title> of the HTML page the server serves at /, or null',
  })
  readonly title: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Web app',
    description: 'What the agent called the server, or null',
  })
  readonly label: string | null;

  constructor(server: KeptServerDto) {
    this.port = server.port;
    this.address = server.address;
    this.process = server.process;
    this.command = [...server.command];
    this.cwd = server.cwd;
    this.title = server.title;
    this.label = server.label;
  }
}

export class SandboxServersResponseDto {
  @ApiProperty({
    type: [KeptServerResponseDto],
    description:
      'Every server that a sandbox of the same task or chat kept, the most recently kept first',
  })
  readonly servers: KeptServerResponseDto[];

  constructor(servers: readonly KeptServerDto[]) {
    this.servers = servers.map((each) => new KeptServerResponseDto(each));
  }
}
