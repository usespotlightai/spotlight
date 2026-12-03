import { pullRequestStageOf } from '@github/infrastructure/persistence/drizzle/mappers/pull-request-stage.mapper';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

const CLOSED = new Date('2027-05-30T10:00:00.000Z');

describe('pullRequestStageOf', () => {
  it('takes back an open pull request, and a closed or merged one with or without the time it closed', () => {
    expect(pullRequestStageOf({ state: 'open', closedAt: null })).toEqual({
      kind: 'open',
    });
    expect(pullRequestStageOf({ state: 'merged', closedAt: CLOSED })).toEqual({
      kind: 'merged',
      closedAt: CLOSED,
    });
    expect(pullRequestStageOf({ state: 'closed', closedAt: null })).toEqual({
      kind: 'closed',
      closedAt: null,
    });
  });

  it('is refused when open with a time it was closed', () => {
    expect(() =>
      pullRequestStageOf({ state: 'open', closedAt: CLOSED }),
    ).toThrow(
      new InconsistentStateError(
        'pull request',
        'is open but has a time it was closed',
      ),
    );
  });
});
