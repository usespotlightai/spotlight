import { ApiProperty } from '@nestjs/swagger';
import {
  TASK_SERVER_STATES,
  type TaskServerDto,
  type TaskServerState,
} from '@work/application/dto/task-server.dto';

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

  @ApiProperty({
    enum: TASK_SERVER_STATES,
    example: 'running',
    description:
      'running while it listens; stopped when the sandbox kept it but it does not listen now',
  })
  readonly state: TaskServerState;

  constructor(server: TaskServerDto) {
    this.port = server.port;
    this.address = server.address;
    this.process = server.process;
    this.command = [...server.command];
    this.cwd = server.cwd;
    this.title = server.title;
    this.label = server.label;
    this.state = server.state;
  }
}
