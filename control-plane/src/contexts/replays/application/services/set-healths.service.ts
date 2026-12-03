import type { StationConfigs } from '@replays/application/services/station-configs.service';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import {
  type ClaimFlips,
  claimFlipsOf,
} from '@replays/domain/services/claim-flips';
import { observedCostPerRun } from '@replays/domain/services/comparable-sample';
import { minGainUnder } from '@replays/domain/services/gain-estimate';
import {
  HEALTH_SAMPLES_PER_GROUP,
  healthReplaysOf,
  healthSamplesOf,
  missingReferencesOf,
  type SetHealth,
  setHealthOf,
  wantsCalibration,
} from '@replays/domain/services/set-health';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export interface LiveStandard {
  readonly minGain: number;
  readonly threshold: ReplayThreshold | null;
  readonly fingerprint: StationFingerprint | null;
}

interface AtStation {
  readonly lineId: LineId;
  readonly stationId: StationId;
}

export class SetHealths {
  constructor(
    private readonly configs: StationConfigs,
    private readonly replays: ReplayRepository,
    private readonly candidates: CandidateRepository,
  ) {}

  async standardAt(station: AtStation): Promise<LiveStandard> {
    const live = await this.configs.live(station.lineId, station.stationId);

    return {
      minGain: minGainUnder(live?.threshold ?? null),
      threshold: live?.threshold ?? null,
      fingerprint: live?.fingerprint ?? null,
    };
  }

  async standardsAt(
    stations: readonly AtStation[],
  ): Promise<ReadonlyMap<string, LiveStandard>> {
    const distinct = [
      ...new Map(stations.map((each) => [each.stationId.value, each])).values(),
    ];

    return new Map(
      await Promise.all(
        distinct.map(
          async (each) =>
            [each.stationId.value, await this.standardAt(each)] as const,
        ),
      ),
    );
  }

  async ofSet(set: ReplaySet, standard: LiveStandard): Promise<SetHealth> {
    const read = healthSamplesOf(
      await this.replays.healthSamplesOfSets(
        [set.id],
        HEALTH_SAMPLES_PER_GROUP,
      ),
    );
    const references = await Promise.all(
      missingReferencesOf(read).map((each) => this.replays.find(each)),
    );
    const replayed = healthReplaysOf(
      read,
      references.flatMap((each) => (each ? [each] : [])),
      set.id,
    ).map((each) => each.outcome());
    const candidates =
      replayed.length === 0
        ? []
        : await this.candidates.findMany(
            replayed.map((each) => each.candidateId),
          );

    return setHealthOf(
      replayed,
      candidates,
      standard.fingerprint,
      standard.minGain,
    );
  }

  async claimFlipsIn(replayId: ReplayId): Promise<readonly ClaimFlips[]> {
    const replay = await this.replays.find(replayId);

    return replay ? claimFlipsOf(replay.entries) : [];
  }

  async liveCostPerRun(
    set: ReplaySet,
    liveFingerprint: StationFingerprint,
    currency: string,
  ): Promise<Money | null> {
    const replays = await this.replays.ofSet(set.id);
    const live = (
      await this.candidates.findMany(replays.map((each) => each.candidateId))
    ).filter((each) => each.fingerprint.equals(liveFingerprint));

    return observedCostPerRun(
      replays.filter((each) =>
        live.some((candidate) => candidate.id.equals(each.candidateId)),
      ),
      currency,
    );
  }

  async calibrationWanted(
    set: ReplaySet,
    liveFingerprint: StationFingerprint,
  ): Promise<boolean> {
    const replays = await this.replays.ofSet(set.id);
    const candidates = await this.candidates.findMany(
      replays.map((each) => each.candidateId),
    );

    return wantsCalibration(
      set,
      replays.map((each) => each.outcome()),
      candidates,
      liveFingerprint,
    );
  }
}
