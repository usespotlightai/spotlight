import { memoryChangePullRequest } from '@maintenance/domain/services/memory-change-pull-request';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const URL = 'https://github.com/acme/handbook/pull/7';
const decided = {
  decidedAt: new Date('2026-12-01T09:00:00.000Z'),
  decidedBy: UserId.of('user_1'),
  heldUntil: new Date('2027-03-01T09:00:00.000Z'),
};

describe('the pull request of a memory change', () => {
  it('is none before the change opens one, and none for a change the team closed before it had one', () => {
    expect(
      memoryChangePullRequest({ state: 'pending', pullRequest: null }),
    ).toBeNull();
    expect(
      memoryChangePullRequest({
        state: 'rejected',
        pullRequest: null,
        ...decided,
      }),
    ).toBeNull();
    expect(memoryChangePullRequest(null)).toBeNull();
  });

  it('is open while the team reviews it, merged once applied and closed once rejected', () => {
    expect(
      memoryChangePullRequest({ state: 'pending', pullRequest: URL }),
    ).toEqual({ url: URL, state: 'open' });
    expect(
      memoryChangePullRequest({ state: 'applied', pullRequest: URL }),
    ).toEqual({ url: URL, state: 'merged' });
    expect(
      memoryChangePullRequest({
        state: 'rejected',
        pullRequest: URL,
        ...decided,
      }),
    ).toEqual({ url: URL, state: 'closed' });
  });
});
