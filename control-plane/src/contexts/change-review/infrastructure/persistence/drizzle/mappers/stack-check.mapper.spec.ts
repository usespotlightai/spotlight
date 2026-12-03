import { RunnerAssignment } from '@change-review/domain/value-objects/runner-assignment.vo';
import {
  type CheckOutcome,
  queueTimeout,
  WHOLE_STEP,
} from '@change-review/domain/value-objects/stack-check.vo';
import { stackCheckStageOf } from '@change-review/infrastructure/persistence/drizzle/mappers/stack-check.mapper';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { Provisioning } from '@shared-kernel/domain/value-objects/provisioning.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-10-02T09:00:00.000Z');
const HISTORY = { attempts: 1, provisioning: Provisioning.none() };

const checked: CheckOutcome = {
  status: 'checked',
  skip: null,
  whole: { step: WHOLE_STEP, passed: true, output: '', durationMs: 1 },
  layers: [],
  checkedAt: NOW,
};

const skipped: CheckOutcome = {
  status: 'skipped',
  skip: queueTimeout(),
  whole: null,
  layers: [],
  checkedAt: NOW,
};

const released = RunnerAssignment.none()
  .claimedBy(RunnerId.of('pooled_1'), NOW)
  .released();

describe('stackCheckStageOf', () => {
  it('takes back each status with the outcome it holds', () => {
    expect(
      stackCheckStageOf({
        status: 'waiting',
        outcome: null,
        assignment: RunnerAssignment.none(),
      }),
    ).toEqual({ kind: 'waiting', assignment: RunnerAssignment.none() });
    expect(
      stackCheckStageOf({
        status: 'redrafting',
        outcome: checked,
        assignment: released,
      }),
    ).toEqual({ kind: 'redrafting', outcome: checked, history: HISTORY });
    expect(
      stackCheckStageOf({
        status: 'skipped',
        outcome: skipped,
        assignment: released,
      }),
    ).toEqual({ kind: 'skipped', outcome: skipped, history: HISTORY });
  });

  it('does not come back in a state it could not have entered', () => {
    expect(() =>
      stackCheckStageOf({
        status: 'checked',
        outcome: null,
        assignment: released,
      }),
    ).toThrow(
      new InconsistentStateError(
        'change stack check',
        'is checked with no outcome',
      ),
    );
    expect(() =>
      stackCheckStageOf({
        status: 'waiting',
        outcome: checked,
        assignment: RunnerAssignment.none(),
      }),
    ).toThrow(
      new InconsistentStateError(
        'change stack check',
        'is waiting with a checked outcome',
      ),
    );
    expect(() =>
      stackCheckStageOf({
        status: 'skipped',
        outcome: checked,
        assignment: released,
      }),
    ).toThrow(InconsistentStateError);
  });

  it('is refused when it no longer waits, yet still holds a runner', () => {
    expect(() =>
      stackCheckStageOf({
        status: 'checked',
        outcome: checked,
        assignment: RunnerAssignment.none().claimedBy(
          RunnerId.of('pooled_1'),
          NOW,
        ),
      }),
    ).toThrow(
      new InconsistentStateError(
        'change stack check',
        'is checked, yet still holds a runner',
      ),
    );
  });
});
