import type { StationConfigs } from '@replays/application/services/station-configs.service';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import {
  type ClaimFlips,
  claimFlipsOf,
} from '@replays/domain/services/claim-flips';
import { minGainUnder } from '@replays/domain/services/gain-estimate';
import {
  HEALTH_SAMPLES_PER_GROUP,
  healthReplaysOf,
  healthSamplesOf,
  type JudgeConsistency,
  type OracleReading,
  measuredUnderway,
  missingReferencesOf,
  type SetHealth,
  setHealthOf,
  wantsCalibration,
} from '@replays/domain/services/set-health';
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
    const health = await this.measured(set, standard);

    return health.judge?.earlierConfig && standard.fingerprint
      ? this.withCalibrationUnderway(set, health, standard.fingerprint)
      : health;
  }

  private async measured(
    set: ReplaySet,
    standard: LiveStandard,
  ): Promise<SetHealth> {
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

  private async withCalibrationUnderway(
    set: ReplaySet,
    health: SetHealth,
    liveFingerprint: StationFingerprint,
  ): Promise<SetHealth> {
    const replays = (await this.replays.inProgressOfTeam(set.teamId)).filter(
      (each) =>
        each.setId.equals(set.id) && each.calibration && each.isDispatching,
    );
    const candidates = await this.candidates.findMany(
      replays.map((each) => each.candidateId),
    );

    return measuredUnderway(
      health,
      replays.map((each) => each.outcome()),
      candidates,
      liveFingerprint,
    );
  }

  // How often the judge agreed with itself on the live config's newest calibration, as the search gate reads it.
  async judgeOf(set: ReplaySet): Promise<JudgeConsistency | null> {
    return (await this.ofSet(set, await this.standardAt(set.station))).judge;
  }

  // What the newest replay of the live config handed each run's answer read, or will read, searched or not.
  async oracleOf(set: ReplaySet): Promise<OracleReading | null> {
    const standard = await this.standardAt(set.station);

    return (await this.measured(set, standard)).oracle;
  }

  async claimFlipsIn(replayId: ReplayId): Promise<readonly ClaimFlips[]> {
    const replay = await this.replays.find(replayId);

    return replay ? claimFlipsOf(replay.entries) : [];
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
