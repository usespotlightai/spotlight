import { tokenHashOf } from '@runners/domain/aggregates/sandbox.fake-spec';
import {
  baseRecordOf,
  type SandboxRow,
  toSandbox,
  toSandboxRow,
} from '@runners/infrastructure/persistence/drizzle/mappers/sandbox.mapper';
import type { SandboxBaseRecord } from '@runners/infrastructure/persistence/drizzle/schemas/runner.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

const STARTED_AT = new Date('2026-01-01T00:00:00.000Z');

const GONE_AT = new Date('2026-01-01T01:00:00.000Z');

const WARM = {
  lineId: 'line_1',
  labelGroups: [['gpu']],
  image: null,
  checkouts: [{ path: 'widgets', setup: 'npm ci' }],
  fingerprint: 'fingerprint_1',
};

const aRow = (over: Partial<SandboxRow> = {}): SandboxRow => ({
  id: 'sandbox_1',
  workspaceId: 'ws_1',
  key: 'task-task_1',
  hostId: '01J8ZQ4Y7N3K5V2W9X6RTBHCDE',
  poolId: 'pool_1',
  trustId: null,
  tokenHash: tokenHashOf('sandbox_1').value,
  workingCopyStore: null,
  workingCopyBase: null,
  state: 'open',
  leases: [],
  idleSince: STARTED_AT,
  hostMissedSince: null,
  startedAt: STARTED_AT,
  goneAt: null,
  warm: null,
  base: null,
  retiring: false,
  version: 0,
  ...over,
});

describe('toSandbox', () => {
  it('keeps the attempt that holds it apart from that of an archive, where a server that does not know it reads past it', () => {
    const lease = {
      kind: 'run',
      holder: 'run_1',
      renewedAt: STARTED_AT.toISOString(),
    };
    const read = toSandbox(
      aRow({ leases: [{ ...lease, runAttempt: 2 }], idleSince: null }),
    );

    expect(read.leases[0]?.attempt).toBe(2);
    expect(toSandboxRow(read).leases).toEqual([{ ...lease, runAttempt: 2 }]);
    expect(
      toSandbox(aRow({ leases: [lease], idleSince: null })).leases[0]?.attempt,
    ).toBeNull();
  });

  it('reads an open sandbox placed on a host', () => {
    const read = toSandbox(aRow());

    expect(read.current).toBe('open');
    expect(read.hostId?.value).toBe('01J8ZQ4Y7N3K5V2W9X6RTBHCDE');
    expect(read.source?.poolId?.value).toBe('pool_1');
    expect(read.tokenHash).toEqual(tokenHashOf('sandbox_1'));
  });

  it('reads a requested sandbox with no host, token or pool', () => {
    const read = toSandbox(
      aRow({ hostId: null, poolId: null, tokenHash: null }),
    );

    expect(read.isRequested).toBe(true);
  });

  it('reads a gone sandbox with the time it was gone and the warm part it had', () => {
    const read = toSandbox(
      aRow({ key: null, state: 'gone', goneAt: GONE_AT, warm: WARM }),
    );

    expect(read.goneAt).toEqual(GONE_AT);
    expect(read.lostWhileWarm).toBe(true);
  });

  it('reads the store a warm sandbox keeps working copies in, and Spotlight’s archives for one recorded before warm sandboxes named a store', () => {
    const inStore = toSandbox(
      aRow({
        key: null,
        warm: {
          ...WARM,
          workingCopies: { kind: 'store', store: 'pando-eu' },
        },
      }),
    );
    const before = toSandbox(aRow({ key: null, warm: WARM }));

    expect(inStore.warm?.placement.workingCopies.toParts()).toEqual({
      kind: 'store',
      store: 'pando-eu',
    });
    expect(before.warm?.placement.workingCopies.toParts()).toEqual({
      kind: 'spotlight',
    });
  });

  it('reads no sandbox with a host but no token or pool, or a token or pool with no host', () => {
    expect(() => toSandbox(aRow({ poolId: null }))).toThrow(
      'has a host with no token or pool, or a token or pool with no host',
    );
    expect(() => toSandbox(aRow({ tokenHash: null }))).toThrow(
      InconsistentStateError,
    );
    expect(() => toSandbox(aRow({ hostId: null }))).toThrow(
      InconsistentStateError,
    );
  });

  it('reads no sandbox whose time it was gone does not match its state', () => {
    expect(() => toSandbox(aRow({ state: 'gone' }))).toThrow(
      'has a time it was gone that does not match its state',
    );
    expect(() => toSandbox(aRow({ goneAt: GONE_AT }))).toThrow(
      InconsistentStateError,
    );
    expect(() =>
      toSandbox(aRow({ state: 'draining', goneAt: GONE_AT })),
    ).toThrow(InconsistentStateError);
  });

  it('reads no sandbox that retires while it drains or is gone', () => {
    expect(() =>
      toSandbox(aRow({ state: 'draining', retiring: true })),
    ).toThrow('retires while it drains, is gone or has no key');
    expect(() =>
      toSandbox(aRow({ state: 'gone', goneAt: GONE_AT, retiring: true })),
    ).toThrow(InconsistentStateError);
    expect(toSandbox(aRow({ retiring: true })).isRetiring).toBe(true);
  });

  it('reads no sandbox in a state it does not know', () => {
    expect(() => toSandbox(aRow({ state: 'paused' }))).toThrow(
      'is in an unknown state (paused)',
    );
  });

  it('reads no draining sandbox that no host started', () => {
    expect(() =>
      toSandbox(
        aRow({
          state: 'draining',
          hostId: null,
          poolId: null,
          tokenHash: null,
        }),
      ),
    ).toThrow(
      'is draining or held by a run or an archive while no host started it',
    );
  });

  it('reads no open warm sandbox that retires', () => {
    expect(() =>
      toSandbox(aRow({ key: null, warm: WARM, retiring: true })),
    ).toThrow(InconsistentStateError);
  });

  it('reads no warm sandbox that drains', () => {
    expect(() =>
      toSandbox(aRow({ key: null, state: 'draining', warm: WARM })),
    ).toThrow('is warm while it has a key, a lease or drains');
  });

  describe('a base build', () => {
    const BASE = {
      name: 'base-v1',
      from: 'base-v0',
      store: 's3://team-a',
      requester: { kind: 'pool', id: 'pool_1' },
      repositories: ['acme/widgets'],
      state: 'failed',
      error: 'The setup of widgets exited with code 1.',
      timings: { open: 1_200, warm: 720_000, snapshot: null, close: null },
      orderedAt: '2025-12-31T23:50:00.000Z',
      claimedAt: STARTED_AT.toISOString(),
      endedAt: GONE_AT.toISOString(),
    };
    const baseRow = (base: SandboxBaseRecord) =>
      aRow({
        key: null,
        state: 'gone',
        goneAt: GONE_AT,
        warm: {
          ...WARM,
          workingCopies: { kind: 'store', store: 's3://team-a' },
        },
        base,
      });

    it('reads and writes the same record', () => {
      const read = toSandbox(baseRow(BASE));

      expect(read.base?.state).toBe('failed');
      expect(read.base?.claimedAt).toEqual(STARTED_AT);
      expect(baseRecordOf(read.base)).toEqual(BASE);
    });

    it('reads and writes a gone build that drained, so has no warm part', () => {
      const row = aRow({
        key: null,
        state: 'gone',
        goneAt: GONE_AT,
        warm: null,
        base: { ...BASE, state: 'built', error: null },
      });
      const read = toSandbox(row);

      expect(read.warm).toBeNull();
      expect(read.base?.state).toBe('built');
      expect(toSandboxRow(read)).toEqual(row);
      expect(toSandbox(toSandboxRow(read)).base?.endedAt).toEqual(GONE_AT);
    });

    it('calls a corrupt record inconsistent, not an invalid request', () => {
      expect(() =>
        toSandbox(
          baseRow({
            ...BASE,
            timings: { ...BASE.timings, open: -1 },
          }),
        ),
      ).toThrow(InconsistentStateError);
      expect(() => toSandbox(baseRow({ ...BASE, state: 'built' }))).toThrow(
        InconsistentStateError,
      );
      expect(() => toSandbox(baseRow({ ...BASE, state: 'stuck' }))).toThrow(
        InconsistentStateError,
      );
      expect(() =>
        toSandbox(baseRow({ ...BASE, store: 's3://team-b' })),
      ).toThrow(InconsistentStateError);
    });
  });

  it('reads and writes since when Spotlight misses the host', () => {
    const row = aRow({ hostMissedSince: GONE_AT });
    const sandbox = toSandbox(row);

    expect(sandbox.hostMissedSince).toEqual(GONE_AT);
    expect(toSandboxRow(sandbox)).toEqual(row);
  });

  it('reads and writes the store and base the sandbox opened its working copy with', () => {
    const row = aRow({
      workingCopyStore: 's3://team-a',
      workingCopyBase: 'base-v1',
    });
    const sandbox = toSandbox(row);

    expect(sandbox.workingCopies?.store.value).toBe('s3://team-a');
    expect(sandbox.workingCopies?.base?.value).toBe('base-v1');
    expect(toSandboxRow(sandbox)).toMatchObject({
      workingCopyStore: 's3://team-a',
      workingCopyBase: 'base-v1',
    });
  });
});
