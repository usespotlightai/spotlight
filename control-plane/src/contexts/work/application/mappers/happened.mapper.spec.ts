import type { Happened } from '@work/application/contracts/happenings.contract';
import { HappenedMapper } from '@work/application/mappers/happened.mapper';
import { describe, expect, it } from 'vitest';

const CLOSED: Happened = {
  happening: 'github.pull_request.closed-unmerged',
  summary: 'The pull request was closed without being merged.',
  answers: false,
  state: 'raised',
  correlationKeys: { branch: 'spotlight/task_1', marks: [] },
  message: null,
  ourOwn: false,
  opens: null,
  closedPullRequest: 'https://github.com/acme/api/pull/7',
  closedUnmerged: true,
};

describe('HappenedMapper.toReceivedHappening', () => {
  it('says that a bot closed the pull request only when it is known', () => {
    const closedByBot = (happened: Happened) =>
      HappenedMapper.toReceivedHappening(happened)?.payload.closedByBot;

    expect(closedByBot({ ...CLOSED, closedByBot: true })).toBe(true);
    expect(closedByBot(CLOSED)).toBe(false);
  });

  it('says when the pull request closed, if it is known', () => {
    const closedAt = new Date('2026-09-29T12:00:00.000Z');
    const closedAtOf = (happened: Happened) =>
      HappenedMapper.toReceivedHappening(happened)?.payload.closedAt;

    expect(closedAtOf({ ...CLOSED, closedAt })).toEqual(closedAt);
    expect(closedAtOf(CLOSED)).toBeNull();
  });
});
