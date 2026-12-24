import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AddTaskRequestDto {
  @ApiPropertyOptional({
    example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13',
    format: 'uuid',
    description:
      'The id of the new task. With it, the same request sent again adds no second task: Spotlight answers 409. Left out, Spotlight makes one.',
  })
  readonly id?: string;

  @ApiProperty({ example: 'Fix the queue', maxLength: 200 })
  readonly title!: string;

  @ApiPropertyOptional({
    example: '## Steps\n\nReproduce, then fix.',
    maxLength: 20000,
    nullable: true,
    type: String,
    description: 'Markdown. Left out or blank for a task with no description.',
  })
  readonly description?: string | null;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: 'Uploads to attach, by the id each was granted',
  })
  readonly attachments?: string[];

  @ApiPropertyOptional({
    example: 'release/1.x',
    nullable: true,
    type: String,
    description:
      'The branch the task starts from and opens its pull request into. Left out or blank for the default branch of each repository.',
  })
  readonly base?: string | null;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description:
      'Tasks this one waits for, by id. A task that waits for open tasks opens in Backlog and moves to the first station of its line when they are completed.',
  })
  readonly blockedBy?: string[];

  @ApiPropertyOptional({
    description:
      'True to refuse the request with 422 when it would start or stop an agent. Use it for a request that waited for a connection',
  })
  readonly onlyWithoutAgent?: boolean;
}
