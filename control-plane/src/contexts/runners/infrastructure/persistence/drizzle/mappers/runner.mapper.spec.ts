import {
  type RunnerRow,
  toRunner,
} from '@runners/infrastructure/persistence/drizzle/mappers/runner.mapper';
import { describe, expect, it } from 'vitest';

const STARTED_AT = new Date('2026-01-01T00:00:00.000Z');

const later = (ms: number): Date => new Date(STARTED_AT.getTime() + ms);

const aRow = (over: Partial<RunnerRow> = {}): RunnerRow => ({
  id: 'runner_1',
  workspaceId: 'ws_1',
  poolId: 'pool_1',
  trustId: null,
  platform: false,
  hostId: null,
  entersSandboxId: null,
  labels: [],
  tokenHash: 'a'.repeat(64),
  egressTokenHash: null,
  proxyCredentialHash: null,
  harnesses: [],
  supportedModels: {},
  harnessVersions: {},
  image: null,
  isDefault: false,
  workKind: null,
  workId: null,
  claimBy: later(60_000),
  startedAt: STARTED_AT,
  claimedAt: null,
  lastHeartbeatAt: null,
  egressRefusedAt: null,
  endedAt: null,
  version: 0,
  ...over,
});

describe('toRunner', () => {
  it('reads when Spotlight refused the egress of a runner', () => {
    expect(
      toRunner(aRow({ egressRefusedAt: later(1_000) })).egressRefusedAt,
    ).toEqual(later(1_000));
    expect(toRunner(aRow()).egressWasRefused).toBe(false);
  });

  it('reads a runner that waits for work', () => {
    expect(toRunner(aRow()).status).toBe('waiting');
  });

  it('reads a runner that works on what it claimed', () => {
    const read = toRunner(
      aRow({
        workKind: 'run',
        workId: 'run_1',
        claimedAt: later(1_000),
        lastHeartbeatAt: later(2_000),
      }),
    );

    expect(read.status).toBe('working');
    expect(read.work?.id).toBe('run_1');
    expect(read.claimedAt).toEqual(later(1_000));
  });

  it('reads a runner that ended with the work it claimed', () => {
    const read = toRunner(
      aRow({
        workKind: 'run',
        workId: 'run_1',
        claimedAt: later(1_000),
        endedAt: later(3_000),
      }),
    );

    expect(read.status).toBe('ended');
    expect(read.work?.id).toBe('run_1');
    expect(read.endedAt).toEqual(later(3_000));
  });

  it('takes the first heartbeat as the claim time of a runner that kept none', () => {
    expect(
      toRunner(
        aRow({
          workKind: 'run',
          workId: 'run_1',
          lastHeartbeatAt: later(2_000),
        }),
      ).claimedAt,
    ).toEqual(later(2_000));
  });

  it('reads no runner with the kind of its work but not the work', () => {
    expect(() => toRunner(aRow({ workKind: 'run' }))).toThrow(
      'has a claim time without work, or work without a claim time',
    );
  });

  it('reads no runner with work of an unknown kind', () => {
    expect(() =>
      toRunner(aRow({ workKind: 'deploy', workId: 'run_1' })),
    ).toThrow('has a lease on work of an unknown kind (deploy)');
  });

  it('reads a runner with work but no kind of work as waiting', () => {
    expect(toRunner(aRow({ workId: 'run_1' })).status).toBe('waiting');
  });
});
