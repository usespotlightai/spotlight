import type { ConfigChangeNoticesPort } from '@insights/application/ports/config-change-notices.port';
import type { ConfigChangeOutcomeLocksPort } from '@insights/application/ports/config-change-outcome-locks.port';
import type { StationNamesPort } from '@insights/application/ports/station-names.port';
import {
  worseHeadlineOf,
  worsePointsOf,
} from '@insights/application/rendering/config-change-outcome-words';
import type { ConfigChangeOutcome } from '@insights/domain/aggregates/config-change-outcome.aggregate';
import type { ConfigChangeOutcomeConcluded } from '@insights/domain/events/config-change-outcome-concluded.event';
import type { ConfigChangeOutcomeOpened } from '@insights/domain/events/config-change-outcome-opened.event';
import type {
  ConfigChangeOutcomeRepository,
  GoverningConfig,
} from '@insights/domain/repositories/config-change-outcome.repository';

const startOf = (outcome: ConfigChangeOutcome): GoverningConfig => ({
  stationId: outcome.station.stationId,
  fingerprint: outcome.change.after,
  beganAt: outcome.change.tookEffectAt,
  runId: outcome.change.firstRunId,
});

export class AdviseWorseConfigChanges {
  constructor(
    private readonly outcomes: ConfigChangeOutcomeRepository,
    private readonly stations: StationNamesPort,
    private readonly notices: ConfigChangeNoticesPort,
    private readonly locks: ConfigChangeOutcomeLocksPort,
  ) {}

  async opened(event: ConfigChangeOutcomeOpened): Promise<void> {
    const outcome = await this.outcomes.find(event.outcomeId);

    if (!outcome) {
      return;
    }

    const previous = await this.outcomes.previousStarting(startOf(outcome));

    if (previous) {
      await this.notices.resolveWorse({
        outcomeId: previous.id,
        teamId: previous.station.teamId,
      });
    }
  }

  // An outcome measured again that is no longer worse lets go of its advice.
  async concluded(event: ConfigChangeOutcomeConcluded): Promise<void> {
    if (!event.worse) {
      await this.notices.resolveWorse({
        outcomeId: event.outcomeId,
        teamId: event.teamId,
      });
      return;
    }

    await this.locks.atStation(event.stationId, async () => {
      const outcome = await this.outcomes.find(event.outcomeId);

      if (
        !outcome?.worse ||
        (await this.outcomes.nextStarting(startOf(outcome)))
      ) {
        return;
      }

      const { stationId } = outcome.station;

      // Nobody can change the config of a deleted station, so there is nothing to advise.
      if (await this.stations.isDeleted(stationId)) {
        return;
      }

      const name = await this.stations.nameOf(stationId);

      await this.notices.adviseWorse({
        outcomeId: outcome.id,
        ...outcome.station,
        pullRequest: outcome.pullRequest,
        headline: worseHeadlineOf(outcome, name),
        points: worsePointsOf(outcome),
      });
    });
  }
}
