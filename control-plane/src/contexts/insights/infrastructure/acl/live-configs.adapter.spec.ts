import { WorkLiveConfigs } from '@insights/infrastructure/acl/live-configs.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type {
  LiveStationConfig,
  StationConfigCandidatesPort,
} from '@work/application/ports/station-config-candidates.port';
import { describe, expect, it } from 'vitest';

const FULL = 'a'.repeat(64);
const AGENT = 'b'.repeat(64);

const configsOf = (live: LiveStationConfig | null) =>
  new WorkLiveConfigs(
    partial<StationConfigCandidatesPort>({ live: async () => live }),
  );

const read = (live: LiveStationConfig | null) =>
  configsOf(live).of(LineId.of('line_1'), StationId.of('station_1'));

describe('WorkLiveConfigs', () => {
  it('reads the live config Work names, as replays read it', async () => {
    const live = await read(
      partial<LiveStationConfig>({
        config: partial<LiveStationConfig['config']>({ fingerprint: FULL }),
        agentFingerprint: AGENT,
      }),
    );

    expect(live?.fingerprint).toBe(FULL);
    expect(live?.agentFingerprint).toBe(AGENT);
  });

  it('names none where Work names a fingerprint Insights cannot read', async () => {
    const live = await read(
      partial<LiveStationConfig>({
        config: partial<LiveStationConfig['config']>({ fingerprint: FULL }),
        agentFingerprint: 'not-a-fingerprint',
      }),
    );

    expect(live).toBeNull();
  });

  it('names none where Work names none', async () => {
    expect(await read(null)).toBeNull();
  });
});
