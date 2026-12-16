import type { JudgeReading } from '@replays/domain/value-objects/team-judge.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const JUDGES = Symbol('REPLAYS_JUDGES');

export interface JudgesPort {
  /** The team's judge as it stands now; never a default. */
  of(teamId: TeamId): Promise<JudgeReading>;
}
