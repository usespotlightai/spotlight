import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { approvalStageOf } from '@work/infrastructure/persistence/drizzle/mappers/approval-stage.mapper';
import type { ApprovalRow } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { describe, expect, it } from 'vitest';

const AT = '2026-11-16T09:00:00.000Z';

const pending: ApprovalRow = {
  subject: {
    kind: 'harness-permission',
    harness: 'claude-code',
    asks: 'bash',
    title: 'Delete the build',
    input: 'rm -rf build',
    called: null,
  },
  stationId: 'station_build',
  because: 'It deletes files.',
  status: 'pending',
  decidedBy: null,
  decidedAt: null,
  reason: null,
  spent: false,
};

const decided = { decidedBy: 'user_ada', decidedAt: AT, reason: 'Fine.' };

const editedCall: ApprovalRow = {
  ...pending,
  subject: {
    kind: 'tool-call',
    tool: 'linear.create-issue',
    inputs: { title: 'Retry' },
    shapes: { title: { type: 'string' } },
  },
  edited: { title: 'Retry with backoff' },
};

const rejected = (problem: string) =>
  new InconsistentStateError('approval', problem);

describe('approvalStageOf', () => {
  it('reads a pending, an approved and a dismissed approval', () => {
    expect(approvalStageOf(pending)).toEqual({ kind: 'pending' });
    expect(
      approvalStageOf({
        ...pending,
        ...decided,
        status: 'approved',
        spent: true,
      }),
    ).toEqual({
      kind: 'approved',
      decided: { by: UserId.of('user_ada'), at: new Date(AT), reason: 'Fine.' },
      spent: true,
      edited: null,
    });
    expect(
      approvalStageOf({ ...pending, ...decided, status: 'dismissed' }).kind,
    ).toBe('dismissed');
  });

  it('rejects a decision that does not fit its status', () => {
    expect(() => approvalStageOf({ ...pending, ...decided })).toThrow(
      rejected('is pending with a decision'),
    );
    expect(() => approvalStageOf({ ...pending, status: 'approved' })).toThrow(
      rejected('is approved without a decision'),
    );
    expect(() => approvalStageOf({ ...pending, status: 'dismissed' })).toThrow(
      rejected('is dismissed without a decision'),
    );
  });

  it('rejects an approval spent while it is not approved', () => {
    expect(() => approvalStageOf({ ...pending, spent: true })).toThrow(
      rejected('was spent while pending'),
    );
    expect(() =>
      approvalStageOf({
        ...pending,
        ...decided,
        status: 'dismissed',
        spent: true,
      }),
    ).toThrow(rejected('was spent while dismissed'));
  });

  it('rejects edits on an approval that is not approved', () => {
    expect(() => approvalStageOf(editedCall)).toThrow(
      rejected('carries edits while pending'),
    );
    expect(() =>
      approvalStageOf({ ...editedCall, ...decided, status: 'dismissed' }),
    ).toThrow(rejected('carries edits while dismissed'));
    expect(
      approvalStageOf({ ...editedCall, ...decided, status: 'approved' }).kind,
    ).toBe('approved');
  });

  it('rejects a status it does not know', () => {
    expect(() => approvalStageOf({ ...pending, status: 'maybe' })).toThrow(
      rejected('has an unknown status maybe'),
    );
  });
});
