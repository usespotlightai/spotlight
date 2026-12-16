import type { HashPort } from '@replays/application/ports/hash.port';
import type { JudgesPort } from '@replays/application/ports/judges.port';
import type { LinesPort } from '@replays/application/ports/lines.port';
import type {
  CandidateValidation,
  LiveStationConfig,
  StationConfigCandidatesPort,
} from '@replays/application/ports/station-config-candidates.port';
import {
  candidateScoringOf,
  stationHashesOf,
} from '@replays/domain/services/station-identity';
import type { PlannedLine } from '@replays/domain/value-objects/planned-line.vo';
import type { PlannedMemorySets } from '@replays/domain/value-objects/planned-memory-sets.vo';
import { StationChanges } from '@replays/domain/value-objects/station-changes.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import {
  judgeOf,
  type TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type {
  StationConfigFacts,
  StationConfigCandidatesPort as WorkStationConfigCandidatesPort,
} from '@work/application/ports/station-config-candidates.port';

export class StationConfigCandidates implements StationConfigCandidatesPort {
  constructor(
    private readonly candidates: WorkStationConfigCandidatesPort,
    private readonly hash: HashPort,
    private readonly lines: LinesPort,
    private readonly judges: JudgesPort,
  ) {}

  async live(
    lineId: LineId,
    stationId: StationId,
  ): Promise<LiveStationConfig | null> {
    const live = await this.candidates.live(lineId.value, stationId.value);

    if (!live) {
      return null;
    }

    const judge = await this.judgeAt(lineId, stationId);

    return {
      lineKey: live.lineKey,
      fingerprint: StationFingerprint.of(live.config.fingerprint),
      agentFingerprint: StationFingerprint.of(live.agentFingerprint),
      scoring: candidateScoringOf(live.config, judge, this.sha256),
      hashes: this.hashesOf(live.config, judge),
    };
  }

  async validate(
    lineId: LineId,
    stationId: StationId,
    block: unknown,
    line: PlannedLine | null,
    memories: PlannedMemorySets,
  ): Promise<CandidateValidation | null> {
    const validated = await this.candidates.validate(
      lineId.value,
      stationId.value,
      block,
      line ? line.repositories : undefined,
      memories.value,
    );

    if (!validated?.ok) {
      return validated;
    }

    const judge = await this.judgeAt(lineId, stationId);

    return {
      ok: true,
      fingerprint: StationFingerprint.of(validated.candidate.fingerprint),
      hashes: this.hashesOf(validated.candidate, judge),
      liveHashes: this.hashesOf(validated.live, judge),
      scoring: candidateScoringOf(validated.candidate, judge, this.sha256),
      changedFrom: StationChanges.of(
        StationFingerprint.of(validated.live.fingerprint),
        validated.changes,
      ),
      dependsOn: validated.candidate.dependsOn,
      liveDependsOn: validated.live.dependsOn,
    };
  }

  private readonly sha256 = (text: string): string => this.hash.sha256(text);

  private hashesOf(facts: StationConfigFacts, judge: TeamJudge | null) {
    return stationHashesOf(facts, judge, this.sha256);
  }

  // The judge of the station's team: who judges a reading is part of what it scores.
  private async judgeAt(
    lineId: LineId,
    stationId: StationId,
  ): Promise<TeamJudge | null> {
    const station = await this.lines.station(lineId, stationId);

    return station ? judgeOf(await this.judges.of(station.teamId)) : null;
  }
}
