import type { JudgeRefusal } from '@replays/domain/value-objects/judge-refusal.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

// The latest refusal of each team's judge: one a team, replaced by the next.
export interface JudgeRefusalRepository {
  ofTeam(teamId: TeamId): Promise<JudgeRefusal | null>;

  record(refusal: JudgeRefusal): Promise<void>;

  clearOfTeam(teamId: TeamId): Promise<void>;
}
