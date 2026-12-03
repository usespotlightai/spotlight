import { BoundHost } from '@secrets/domain/value-objects/bound-host.vo';
import { Recipient } from '@secrets/domain/value-objects/recipient.vo';
import { SecretFetcher } from '@secrets/domain/value-objects/secret-fetcher.vo';
import { SecretGrant } from '@secrets/domain/value-objects/secret-grant.vo';
import { SecretId } from '@secrets/domain/value-objects/secret-id.vo';
import { runGrantsStageOf } from '@secrets/infrastructure/persistence/drizzle/mappers/run-grants-stage.mapper';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const ENDED_AT = new Date('2026-09-23T12:00:00.000Z');

const GRANT = SecretGrant.of({
  runId: RunId.of('run_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  secretId: SecretId.of('secret_linear'),
  host: BoundHost.of('api.linear.app'),
});

const SIDECAR = SecretFetcher.sidecar(Recipient.of('recipient-key'));

const overLease = new InconsistentStateError(
  'run grants',
  'holds secrets granted to a lease that is over',
);

describe('runGrantsStageOf', () => {
  it('reads active, lease-lost and ended grants', () => {
    expect(
      runGrantsStageOf({ leaseLost: false, endedAt: null }, [GRANT], SIDECAR),
    ).toEqual({ kind: 'active', grants: [GRANT], fetcher: SIDECAR });
    expect(
      runGrantsStageOf({ leaseLost: true, endedAt: null }, [], null),
    ).toEqual({
      kind: 'lease-lost',
    });
    expect(
      runGrantsStageOf({ leaseLost: false, endedAt: ENDED_AT }, [], SIDECAR),
    ).toEqual({
      kind: 'ended',
      at: ENDED_AT,
      leaseLost: false,
      fetcher: SIDECAR,
    });
  });

  it('rejects secrets granted to a lease that is over', () => {
    expect(() =>
      runGrantsStageOf({ leaseLost: false, endedAt: ENDED_AT }, [GRANT], null),
    ).toThrow(overLease);
    expect(() =>
      runGrantsStageOf({ leaseLost: true, endedAt: null }, [GRANT], null),
    ).toThrow(overLease);
  });

  it('rejects a lost lease that keeps who fetched under it', () => {
    expect(() =>
      runGrantsStageOf({ leaseLost: true, endedAt: null }, [], SIDECAR),
    ).toThrow(
      new InconsistentStateError(
        'run grants',
        'lost its lease but keeps who fetched under it',
      ),
    );
  });
});
