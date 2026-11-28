import type {
  HookAtStation,
  HookStation,
  PlannedHookDefinition,
  PlannedHookMatch,
  PlannedHookReading,
  StartingHookAtStation,
} from '@configuration/application/ports/hook-configs.port';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const TEAM_CONFIGURATION = Symbol('TEAM_CONFIGURATION');

export type {
  HookAtStation,
  HookStation,
  PlannedHookDefinition,
  PlannedHookMatch,
  PlannedHookReading,
  StartingHookAtStation,
};

export interface ConfiguredSkill {
  readonly key: string;
  readonly secrets: readonly string[];
}

export interface PlannedIntegration {
  readonly key: string;
  readonly definition: Readonly<Record<string, unknown>> | null;
}

export interface TeamConfigurationPort {
  skills(teamId: TeamId): Promise<readonly ConfiguredSkill[]>;

  hooksAt(
    teamId: TeamId,
    station: HookStation,
    planned: readonly PlannedHookMatch[],
  ): Promise<readonly HookAtStation[]>;

  startingHooksAt(
    teamId: TeamId,
    station: HookStation,
  ): Promise<readonly StartingHookAtStation[]>;

  plannedHooks(
    teamId: TeamId,
    planned: readonly PlannedHookDefinition[],
  ): Promise<readonly PlannedHookReading[]>;

  enablingToolsOnMarks(
    planned: readonly PlannedIntegration[],
  ): Promise<readonly string[]>;
}
