import type { TeamConfigurationPort } from '@configuration/application/ports/team-configuration.port';
import type {
  HooksStation,
  LiveStartingHook,
  PlannedHookReading,
  PlannedHooksPort,
} from '@replays/application/ports/planned-hooks.port';
import type { PlannedHook } from '@replays/domain/value-objects/planned-changes.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export class PlannedHooksReader implements PlannedHooksPort {
  constructor(private readonly configuration: TeamConfigurationPort) {}

  async startingAt(
    teamId: TeamId,
    station: HooksStation,
  ): Promise<readonly LiveStartingHook[]> {
    return (await this.configuration.startingHooksAt(teamId, station)).map(
      ({ key, written }) => ({ key, written }),
    );
  }

  async read(
    teamId: TeamId,
    hooks: readonly PlannedHook[],
  ): Promise<readonly PlannedHookReading[]> {
    if (hooks.length === 0) {
      return [];
    }

    return (
      await this.configuration.plannedHooks(
        teamId,
        hooks.map(({ key, definition, removed }) => ({
          key,
          definition: definition?.fields ?? null,
          removed,
        })),
      )
    ).map(({ key, problems, replayable, written }) => ({
      key,
      problems,
      replayable,
      written,
    }));
  }
}
