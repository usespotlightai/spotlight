import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class MoveTaskRequestDto {
  @ApiProperty({
    example: 'd41f0a2c-8b7e-4f19-9d3a-6c5e2b1a4f80',
    description: 'The station to move the task to, on the same line',
  })
  readonly stationId!: string;

  @ApiProperty({
    example: 3,
    description:
      'The revision the move was based on; a task that has moved since is not moved again',
  })
  readonly revision!: number;

  @ApiPropertyOptional({
    example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13',
    nullable: true,
    type: String,
    description:
      'The task it was dropped after. Left out for the top of the station.',
  })
  readonly afterTaskId?: string | null;

  @ApiPropertyOptional({
    example:
      'The pull request conflicts with main. Rebase it and run the tests.',
    nullable: true,
    type: String,
    description:
      'Why the person moves the task. It goes on the task, so the next run reads it.',
  })
  readonly reason?: string | null;

  @ApiPropertyOptional({
    description:
      'True to refuse the request with 422 when it would start or stop an agent. Use it for a request that waited for a connection',
  })
  readonly onlyWithoutAgent?: boolean;
}
