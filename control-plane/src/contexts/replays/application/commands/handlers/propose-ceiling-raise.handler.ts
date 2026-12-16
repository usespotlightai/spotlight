import type { ProposeCeilingRaiseCommand } from '@replays/application/commands/propose-ceiling-raise.command';
import type { CeilingRaiseProposed } from '@replays/application/dto/ceiling-raise-proposed.dto';
import type { StationView } from '@replays/application/ports/lines.port';
import { moneyView } from '@replays/application/queries/views/replay-views';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import type { TeamAccess } from '@replays/application/services/team-access';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { StationSearchScheduleRepository } from '@replays/domain/repositories/station-search-schedule.repository';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { forbiddenTo } from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

// A start refused under a written ceiling, or a calibration paused on the line's month, offers one action: a config pull request raising that ceiling to what the plan prices.
export class ProposeCeilingRaiseHandler implements CommandHandlerPort<
  ProposeCeilingRaiseCommand,
  CeilingRaiseProposed
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly calibrations: Pick<ReplayCalibrations, 'planOf'>,
    private readonly configs: Pick<StationConfigs, 'live'>,
    private readonly schedules: Pick<
      StationSearchScheduleRepository,
      'ofStation'
    >,
    private readonly pullRequests: Pick<
      ConfigPullRequestRepository,
      'add' | 'openRaisesAt' | 'openRaisesOnLine'
    >,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(
    command: ProposeCeilingRaiseCommand,
  ): Promise<CeilingRaiseProposed> {
    try {
      const access = await this.access.forTeam(
        command.teamId,
        command.actor.principal,
      );
      const station = await this.access.stationAt(access, command.stationId);

      if (!access.mayPlan) {
        return forbiddenTo('plan');
      }

      // A second click finds the pull request the first one opened; the line's month is one for all its stations.
      const open = (
        command.ceiling === 'search_month'
          ? await this.pullRequests.openRaisesOnLine(station.lineId)
          : await this.pullRequests.openRaisesAt(station.stationId)
      ).find((each) => each.raisesWhileOpen(command.ceiling));

      if (open?.ceilingRaise) {
        return {
          outcome: 'proposed',
          pullRequestId: open.id.value,
          raise: {
            ceiling: open.ceilingRaise.ceiling,
            to: moneyView(open.ceilingRaise.to),
            proposed: { url: open.url?.value ?? null },
            failed: null,
          },
        };
      }

      const raise = await this.raiseOf(command, access, station);

      if (!raise) {
        return { outcome: 'nothing-to-raise' };
      }
      if (!station.source) {
        return { outcome: 'no-source' };
      }

      const id = ConfigPullRequestId.of(this.ids.generate());

      await this.transaction.inTransaction(() =>
        this.pullRequests.add(
          ConfigPullRequest.proposeCeiling({
            id,
            raise,
            station: {
              workspaceId: station.workspaceId,
              teamId: station.teamId,
              lineId: station.lineId,
              stationId: station.stationId,
            },
            stationKey: station.key,
            lineKey: station.lineKey,
            source: station.source,
            at: this.clock.now(),
            by: ChangeActor.of(command.actor, station.workspaceId),
          }),
        ),
      );

      return {
        outcome: 'proposed',
        pullRequestId: id.value,
        raise: {
          ceiling: raise.ceiling,
          to: moneyView(raise.to),
          proposed: { url: null },
          failed: null,
        },
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async raiseOf(
    command: ProposeCeilingRaiseCommand,
    access: TeamAccess,
    station: StationView,
  ): Promise<CeilingRaise | null> {
    const live = await this.configs.live(station.lineId, station.stationId);

    if (command.ceiling !== 'search') {
      const set = await this.access.setOfStationOn(access, command.stationId);
      const planned = (await this.calibrations.planOf(set))?.raise ?? null;
      const kept = planned?.ceiling === command.ceiling ? planned : null;

      if (command.ceiling === 'search_month') {
        return kept;
      }

      const threshold = live?.threshold ?? null;
      const asked =
        command.to !== null && threshold
          ? threshold.raiseTo(Money.of(command.to, threshold.ceiling.currency))
          : null;

      return CeilingRaise.furthest(kept, asked);
    }

    const schedule = await this.schedules.ofStation(station.stationId);

    return schedule?.ceilingRaiseUnder(live?.search ?? null) ?? null;
  }
}
