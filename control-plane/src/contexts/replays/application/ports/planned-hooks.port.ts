import type { PlannedHook } from '@replays/domain/value-objects/planned-changes.vo';
import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const PLANNED_HOOKS = Symbol('REPLAYS_PLANNED_HOOKS');

export interface PlannedHookReading {
  readonly key: string;
  readonly problems: readonly ConfigurationProblem[];
  readonly replayable: boolean;
  readonly written: string | null;
}

export interface LiveStartingHook {
  readonly key: string;
  readonly written: string;
}

export interface HooksStation {
  readonly lineKey: string;
  readonly stationKey: string;
}

export interface PlannedHooksPort {
  startingAt(
    teamId: TeamId,
    station: HooksStation,
  ): Promise<readonly LiveStartingHook[]>;

  read(
    teamId: TeamId,
    hooks: readonly PlannedHook[],
  ): Promise<readonly PlannedHookReading[]>;
}
