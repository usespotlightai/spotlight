import type { TeamJudgeResourceDto } from '@configuration/application/dto/team-judge-resource.dto';
import { ApiProperty } from '@nestjs/swagger';
import { ResourceResponseDto } from '@platform/http/dto/resource.response.dto';
import { EFFORTS } from '@shared-kernel/domain/value-objects/effort.vo';

export const JUDGE_HARNESS =
  'The harness every judging session of the team runs on, as in claude-code, whatever harness the judged run used';

export const JUDGE_PROFILE =
  "The team's harness profile, by key, that judging sessions run with, as in careful. It cannot be deleted while the judge names it";

export const JUDGE_MODEL =
  'The model id the harness judges with, such as claude-opus-5-5; an alias such as opus is refused';

export const JUDGE_EFFORT = `How hard the judge thinks: one of ${EFFORTS.join(', ')}`;

export class TeamJudgeResourceResponseDto extends ResourceResponseDto {
  @ApiProperty({ example: '9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84' })
  readonly teamId: string;

  @ApiProperty({ example: 'claude-code', description: JUDGE_HARNESS })
  readonly harness: string;

  @ApiProperty({ example: 'careful', description: JUDGE_PROFILE })
  readonly profile: string;

  @ApiProperty({ example: 'claude-opus-5-5', description: JUDGE_MODEL })
  readonly model: string;

  @ApiProperty({
    example: 'high',
    enum: EFFORTS,
    description: JUDGE_EFFORT,
  })
  readonly effort: string;

  constructor(judge: TeamJudgeResourceDto) {
    super(judge);
    this.teamId = judge.teamId;
    this.harness = judge.harness;
    this.profile = judge.profile;
    this.model = judge.model;
    this.effort = judge.effort;
  }
}
