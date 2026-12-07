import type { StationSearchabilityDto } from '@replays/application/dto/station-searchability.dto';
import type { ReadStationSearchabilityQuery } from '@replays/application/queries/read-station-searchability.query';
import { notSearchableText } from '@replays/application/rendering/not-searchable.text';
import {
  calibrationCaveatText,
  sentBackShortfallSaid,
} from '@replays/application/rendering/skip-advice';
import type { CheckSearchReadiness } from '@replays/application/services/check-search-readiness.service';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import { UnknownStationError } from '@replays/domain/exceptions/unknown-station.error';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import { searchabilityCaveatOf } from '@replays/domain/services/calibration-status';
import {
  blocksSearch,
  notSearchableOf,
} from '@replays/domain/services/station-searchability';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ReadStationSearchabilityHandler implements QueryHandlerPort<
  ReadStationSearchabilityQuery,
  StationSearchabilityDto
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly sets: ReplaySetRepository,
    private readonly configs: StationConfigs,
    private readonly calibrations: Pick<
      ReplayCalibrations,
      'standard' | 'sentBackShortfallOf'
    >,
    private readonly readiness: Pick<CheckSearchReadiness, 'gatesAt'>,
  ) {}

  async execute(
    query: ReadStationSearchabilityQuery,
  ): Promise<StationSearchabilityDto> {
    try {
      const access = await this.access.forTeam(query.teamId, query.principal);
      const station = await this.access.stationAt(access, query.stationId);
      const live = await this.configs.live(station.lineId, station.stationId);

      if (!live) {
        throw new UnknownStationError(query.stationId);
      }

      const set = await this.sets.ofStation(station.stationId);
      // The gates the schedule meets, so a station it refuses never reads as searchable.
      const gates = set
        ? await this.readiness.gatesAt(set, live.search?.objective ?? null)
        : null;
      const status = gates?.calibration ?? null;
      const reasons = notSearchableOf({
        searchesOn: live.search?.enabled === true,
        judged: live.scoring.judge.claims.length > 0,
        replayCheck: live.threshold !== null,
        runsToReplay: set?.entries.length ?? 0,
        refusals: gates?.refusals ?? [],
        claimFlips: gates?.claimFlips ?? [],
      });
      const caveat =
        (gates?.refusals.length ?? 0) === 0
          ? searchabilityCaveatOf(
              gates?.gate ?? null,
              status,
              this.calibrations.standard,
              live,
            )
          : null;
      const shortfall = set
        ? await this.calibrations.sentBackShortfallOf(set)
        : null;

      return {
        stationId: station.stationId.value,
        searchable: !reasons.some(blocksSearch),
        calibration: status?.kind ?? null,
        reasons: reasons.map(notSearchableText),
        caveat: caveat && calibrationCaveatText(caveat.caveat, caveat.progress),
        sentBackShortfall: shortfall && {
          ...shortfall,
          note: sentBackShortfallSaid(shortfall.tasks, shortfall.needed),
        },
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
