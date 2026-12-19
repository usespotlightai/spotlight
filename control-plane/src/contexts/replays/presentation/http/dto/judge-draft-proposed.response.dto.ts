import { ApiProperty } from '@nestjs/swagger';

export class JudgeDraftProposedResponseDto {
  @ApiProperty({
    description:
      'The config pull request Spotlight opens on the line’s repository, in the caller’s name',
  })
  readonly pullRequestId: string;

  constructor(pullRequestId: string) {
    this.pullRequestId = pullRequestId;
  }
}
