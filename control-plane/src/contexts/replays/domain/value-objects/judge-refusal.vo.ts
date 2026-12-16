import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

/**
 * Runs refused a judging session of the team's judge as it was set: the judge's stamp, its identity and the profile
 * it ran with, says which judge. Refusal is decided by the run as ordered, so the same judge is refused again.
 */
export interface JudgeRefusal {
  readonly teamId: TeamId;
  readonly stamp: string;
  readonly at: Date;
}
