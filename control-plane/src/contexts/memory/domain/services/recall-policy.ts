import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const MAX_RECALLED = 10;

interface RecallingRun {
  readonly teamId: TeamId;
  readonly asOf: Date | null;
}

export const recallableBy = (
  memory: StandingMemory,
  run: RecallingRun,
): boolean => memory.isTeams(run.teamId) && memory.standsAt(run.asOf);

export const recordsRecall = (run: RecallingRun): boolean => run.asOf === null;
