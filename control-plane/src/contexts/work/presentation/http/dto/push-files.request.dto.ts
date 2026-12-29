import { ApiProperty } from '@nestjs/swagger';

export class PushedRefRequestDto {
  @ApiProperty({ example: 'refs/heads/fix/queue' })
  readonly ref!: string;

  @ApiProperty({ example: '4a1c2b0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b' })
  readonly from!: string;

  @ApiProperty({ example: '9c8d7e6f5a4b4a1c2b0d9e8f7a6b5c4d3e2f1a0b' })
  readonly to!: string;

  @ApiProperty({
    description: 'Whether the push drops no commit of the branch',
  })
  readonly keepsCommits!: boolean;
}

export class WantedPushFilesRequestDto {
  @ApiProperty({ type: [PushedRefRequestDto] })
  readonly updates!: PushedRefRequestDto[];
}

export class PushFilesRequestDto extends PushedRefRequestDto {
  @ApiProperty({ type: [String], example: ['db/migrations/0042_queue.sql'] })
  readonly files!: string[];

  @ApiProperty({
    description: 'Whether a file is new in the pull request',
  })
  readonly adds!: boolean;

  @ApiProperty({ description: 'Whether the runner could read every file' })
  readonly complete!: boolean;
}

export class TellPushFilesRequestDto {
  @ApiProperty({ type: [PushFilesRequestDto] })
  readonly pushes!: PushFilesRequestDto[];
}
