import { ApiProperty } from '@nestjs/swagger';
import {
  TASK_PULL_REQUEST_CHECKS_STATES,
  TASK_PULL_REQUEST_STATE_NAMES,
  type TaskPullRequestChecksDto,
  type TaskPullRequestDto,
  type TaskPullRequestState,
} from '@work/application/dto/task-pull-request.dto';

export class TaskPullRequestChecksResponseDto {
  @ApiProperty({
    enum: TASK_PULL_REQUEST_CHECKS_STATES,
    example: 'failing',
    description:
      'Where the checks on the head commit stand: passing once all passed, pending while any has not finished, failing once any failed, cancelled when a check was cancelled and none failed, or none while GitHub reports no check',
  })
  readonly state: TaskPullRequestChecksDto['state'];

  @ApiProperty({
    type: String,
    isArray: true,
    example: ['api / test'],
    description: 'The names of the checks that failed on the head commit',
  })
  readonly failed: string[];

  constructor({ state, failed }: TaskPullRequestChecksDto) {
    this.state = state;
    this.failed = [...failed];
  }
}

export class TaskPullRequestResponseDto {
  @ApiProperty({ example: 'https://github.com/acme/api/pull/42' })
  readonly url: string;

  @ApiProperty({
    enum: [...TASK_PULL_REQUEST_STATE_NAMES, null],
    nullable: true,
    example: 'open',
    description:
      'Draft, open, merged or closed; null when Spotlight holds no state for it: not seen on GitHub yet, or removed after the retention period',
  })
  readonly state: TaskPullRequestState | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Fix the queue',
    description: 'Null when Spotlight holds no state for it',
  })
  readonly title: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'octocat',
    description: 'GitHub login of the author; null when not known',
  })
  readonly author: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'https://github.com/octocat.png?size=64',
    description: 'Picture of the author; null for bots and unknown authors',
  })
  readonly authorImage: string | null;

  @ApiProperty({ type: Number, nullable: true, example: 120 })
  readonly additions: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 14 })
  readonly deletions: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 6 })
  readonly changedFiles: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-11-21T10:00:00.000Z',
    description: 'When the pull request last changed on GitHub',
  })
  readonly updatedAt: string | null;

  @ApiProperty({
    type: TaskPullRequestChecksResponseDto,
    nullable: true,
    description:
      'The checks on the head commit, read from GitHub while the pull request is open; null once it is merged or closed, or when GitHub would not report them',
  })
  readonly checks: TaskPullRequestChecksResponseDto | null;

  constructor({ url, summary, checks }: TaskPullRequestDto) {
    this.url = url;
    this.state = summary?.state ?? null;
    this.title = summary?.title ?? null;
    this.author = summary?.author ?? null;
    this.authorImage = summary?.authorImage ?? null;
    this.additions = summary?.additions ?? null;
    this.deletions = summary?.deletions ?? null;
    this.changedFiles = summary?.changedFiles ?? null;
    this.updatedAt = summary?.updatedAt.toISOString() ?? null;
    this.checks = checks ? new TaskPullRequestChecksResponseDto(checks) : null;
  }
}
