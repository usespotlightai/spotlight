import { LiveConfig } from '@insights/domain/value-objects/live-config.vo';
import { endedRecord, factOf } from '@insights/runs.fake-spec';
import { describe, expect, it } from 'vitest';

const FULL = 'a'.repeat(64);
const AGENT = 'b'.repeat(64);
const OTHER = 'c'.repeat(64);

const LIVE = LiveConfig.of({ fingerprint: FULL, agentFingerprint: AGENT });

const runOf = (
  runId: string,
  fingerprints: { fingerprint: string; agentFingerprint: string | null },
) => factOf(endedRecord(runId, fingerprints));

describe('LiveConfig', () => {
  it('counts a run as live by its agent config, whatever its judge', () => {
    expect(
      LIVE.ran(runOf('run_1', { fingerprint: OTHER, agentFingerprint: AGENT })),
    ).toBe(true);
    expect(
      LIVE.ran(runOf('run_2', { fingerprint: FULL, agentFingerprint: OTHER })),
    ).toBe(false);
  });

  it('counts a run recorded before agent configs were kept by its whole config', () => {
    expect(
      LIVE.ran(runOf('run_1', { fingerprint: FULL, agentFingerprint: null })),
    ).toBe(true);
    expect(
      LIVE.ran(runOf('run_2', { fingerprint: OTHER, agentFingerprint: null })),
    ).toBe(false);
  });

  it('ran in a group of runs when any of them ran it', () => {
    const old = runOf('run_1', { fingerprint: OTHER, agentFingerprint: OTHER });
    const live = runOf('run_2', { fingerprint: FULL, agentFingerprint: AGENT });

    expect(LIVE.ranAny([old, live])).toBe(true);
    expect(LIVE.ranAny([old])).toBe(false);
    expect(LIVE.ranAny([])).toBe(false);
  });
});
