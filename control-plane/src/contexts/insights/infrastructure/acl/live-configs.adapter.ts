import type { LiveConfigsPort } from '@insights/application/ports/live-configs.port';
import { ConfigFingerprint } from '@insights/domain/value-objects/config-fingerprint.vo';
import { LiveConfig } from '@insights/domain/value-objects/live-config.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { StationConfigCandidatesPort } from '@work/application/ports/station-config-candidates.port';

export class WorkLiveConfigs implements LiveConfigsPort {
  constructor(private readonly candidates: StationConfigCandidatesPort) {}

  async of(lineId: LineId, stationId: StationId): Promise<LiveConfig | null> {
    const live = await this.candidates.live(lineId.value, stationId.value);
    const fingerprint = ConfigFingerprint.readable(
      live?.config.fingerprint ?? null,
    );
    const agentFingerprint = ConfigFingerprint.readable(
      live?.agentFingerprint ?? null,
    );

    return fingerprint !== null && agentFingerprint !== null
      ? LiveConfig.of({ fingerprint, agentFingerprint })
      : null;
  }
}
