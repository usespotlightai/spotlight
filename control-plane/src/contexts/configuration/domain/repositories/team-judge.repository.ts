import type { TeamJudge } from '@configuration/domain/aggregates/team-judge.aggregate';
import type { TeamJudgeId } from '@configuration/domain/value-objects/team-judge-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const TEAM_JUDGES = Symbol('TEAM_JUDGES');

export interface TeamJudgeRepository {
  withId(id: TeamJudgeId): Promise<TeamJudge | null>;

  ofTeam(teamId: TeamId): Promise<TeamJudge | null>;

  save(judge: TeamJudge): Promise<void>;
}
