import type { MemoryUpkeepSchedule } from '@memory/domain/aggregates/memory-upkeep-schedule.aggregate';
import type { MemoryUpkeep } from '@memory/domain/aggregates/memory-upkeep.aggregate';
import type { UpkeepHistory } from '@memory/domain/services/held-back';
import type { MemoryDecision } from '@memory/domain/value-objects/memory-decision.vo';
import type { MemoryId } from '@memory/domain/value-objects/memory-id.vo';
import type { MemoryUpkeepId } from '@memory/domain/value-objects/memory-upkeep-id.vo';
import type {
  UpkeepFinding,
  UpkeepProposalState,
} from '@memory/domain/value-objects/upkeep-change';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const MEMORY_UPKEEPS = Symbol('MEMORY_UPKEEPS');

export interface LatestRetirement {
  readonly state: UpkeepProposalState;
  readonly decision: MemoryDecision | null;
}

export const MEMORY_UPKEEP_SCHEDULES = Symbol('MEMORY_UPKEEP_SCHEDULES');

export interface MemoryUpkeepRepository {
  add(upkeep: MemoryUpkeep): Promise<void>;

  save(upkeep: MemoryUpkeep): Promise<void>;

  find(id: MemoryUpkeepId): Promise<MemoryUpkeep | null>;

  ofTeam(teamId: TeamId): Promise<readonly MemoryUpkeep[]>;

  remove(upkeep: MemoryUpkeep): Promise<void>;

  historySince(teamId: TeamId, since: Date): Promise<readonly UpkeepHistory[]>;

  latestRetirementsOf(
    teamId: TeamId,
    memoryIds: readonly MemoryId[],
    finding: UpkeepFinding,
  ): Promise<ReadonlyMap<string, LatestRetirement>>;

  retirementIn(
    upkeepId: MemoryUpkeepId,
    teamId: TeamId,
    memoryId: MemoryId,
    finding: UpkeepFinding,
  ): Promise<LatestRetirement | null>;
}

export interface MemoryUpkeepScheduleRepository {
  ofTeam(teamId: TeamId): Promise<MemoryUpkeepSchedule | null>;

  ofTeamLocked(teamId: TeamId): Promise<MemoryUpkeepSchedule | null>;

  add(schedule: MemoryUpkeepSchedule): Promise<void>;

  save(schedule: MemoryUpkeepSchedule): Promise<void>;

  remove(schedule: MemoryUpkeepSchedule): Promise<void>;

  nextDue(now: Date): Promise<MemoryUpkeepSchedule | null>;
}
