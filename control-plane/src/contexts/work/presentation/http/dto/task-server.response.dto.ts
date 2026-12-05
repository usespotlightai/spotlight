import { ApiProperty } from '@nestjs/swagger';
import type { TaskServerDto } from '@work/application/dto/task-server.dto';

export class TaskServerResponseDto {
  @ApiProperty({ example: 5173, description: 'The TCP port that listens' })
  readonly port: number;

  @ApiProperty({
    example: '127.0.0.1',
    description: 'The address it listens on inside the sandbox',
  })
  readonly address: string;

  @ApiProperty({ example: 'node', description: 'The name of the process' })
  readonly process: string;

  @ApiProperty({
    type: [String],
    example: ['node', 'node_modules/.bin/vite'],
    description: 'The arguments the process started with',
  })
  readonly command: string[];

  @ApiProperty({
    example: '/workspace/app',
    description: 'The working directory of the process',
  })
  readonly cwd: string;

  constructor(server: TaskServerDto) {
    this.port = server.port;
    this.address = server.address;
    this.process = server.process;
    this.command = [...server.command];
    this.cwd = server.cwd;
  }
}
