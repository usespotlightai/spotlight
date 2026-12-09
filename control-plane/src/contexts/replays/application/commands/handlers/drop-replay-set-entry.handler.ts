import type { DropReplaySetEntryCommand } from '@replays/application/commands/drop-replay-set-entry.command';
import type { ReplaySetEntryDropped } from '@replays/application/dto/replay-set-view.dto';
import type { RefreshReplaySets } from '@replays/application/services/refresh-replay-sets.service';
import type { ReplaySetViews } from '@replays/application/services/replay-set-views.service';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import { forbiddenTo } from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class DropReplaySetEntryHandler implements CommandHandlerPort<
  DropReplaySetEntryCommand,
  ReplaySetEntryDropped
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly refreshing: Pick<RefreshReplaySets, 'drop'>,
    private readonly views: ReplaySetViews,
  ) {}

  async execute(
    command: DropReplaySetEntryCommand,
  ): Promise<ReplaySetEntryDropped> {
    try {
      const access = await this.access.forTeam(
        command.teamId,
        command.actor.principal,
      );
      const set = await this.access.setOfStationOn(access, command.stationId);

      if (!access.mayPlan) {
        return forbiddenTo('plan');
      }

      await this.refreshing.drop(set.id, RunId.of(command.runId));

      return {
        outcome: 'dropped',
        set: await this.views.of(
          await this.access.setOfStationOn(access, command.stationId),
        ),
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
