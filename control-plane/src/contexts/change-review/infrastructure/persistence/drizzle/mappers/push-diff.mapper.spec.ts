import { RunnerAssignment } from '@change-review/domain/value-objects/runner-assignment.vo';
import { RunnerClaim } from '@change-review/domain/value-objects/runner-claim.vo';
import { pushDiffStageOf } from '@change-review/infrastructure/persistence/drizzle/mappers/push-diff.mapper';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { Provisioning } from '@shared-kernel/domain/value-objects/provisioning.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-16T10:00:00.000Z');
const RUNNER = RunnerId.of('pooled_1');
const POOL = PoolId.of('pool_burst');

const leased = RunnerAssignment.none().claimedBy(RUNNER, NOW);

describe('pushDiffStageOf', () => {
  it('takes a waiting diff back with the runner it holds', () => {
    expect(
      pushDiffStageOf({ status: 'waiting', failure: null, assignment: leased }),
    ).toEqual({ kind: 'waiting', assignment: leased });
  });

  it('takes back a diff that no longer waits with the attempts its runners made', () => {
    const stage = pushDiffStageOf({
      status: 'diffed',
      failure: null,
      assignment: leased.released(),
    });

    expect(stage).toEqual({
      kind: 'diffed',
      history: { attempts: 1, provisioning: Provisioning.none() },
    });
  });

  it('is refused when it failed with no failure, or carries a failure without failing', () => {
    expect(() =>
      pushDiffStageOf({
        status: 'failed',
        failure: null,
        assignment: RunnerAssignment.none(),
      }),
    ).toThrow(
      new InconsistentStateError('push diff', 'is failed with no failure'),
    );
    expect(() =>
      pushDiffStageOf({
        status: 'diffed',
        failure: 'clone failed',
        assignment: RunnerAssignment.none(),
      }),
    ).toThrow(
      new InconsistentStateError('push diff', 'is diffed with a failure'),
    );
  });

  it('is refused when it no longer waits, yet still holds a runner by a lease or a reservation', () => {
    expect(() =>
      pushDiffStageOf({ status: 'diffed', failure: null, assignment: leased }),
    ).toThrow(
      new InconsistentStateError(
        'push diff',
        'is diffed, yet still holds a runner',
      ),
    );
    expect(() =>
      pushDiffStageOf({
        status: 'superseded',
        failure: null,
        assignment: RunnerAssignment.of({
          claim: RunnerClaim.none(),
          reservation: null,
          provisioning: Provisioning.none(),
        }).reservedFor(RUNNER, POOL, NOW),
      }),
    ).toThrow(InconsistentStateError);
  });
});
