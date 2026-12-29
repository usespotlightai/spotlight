import { InvalidPullRequestFilterError } from '@insights/domain/exceptions/invalid-pull-request-filter.error';
import {
  pullRequestFilterOf,
  type PullRequestFilterInput,
} from '@insights/domain/services/pull-request-filter';
import { describe, expect, it } from 'vitest';

const ofWeek = (week: string): PullRequestFilterInput => ({
  repositories: null,
  author: null,
  type: null,
  state: null,
  week,
  reverted: false,
  rounds: null,
  compared: false,
});

describe('pullRequestFilterOf', () => {
  it('narrows to the week that starts on the requested day', () => {
    expect(pullRequestFilterOf(ofWeek('2026-02-27')).week).toEqual({
      from: new Date('2026-02-27T00:00:00.000Z'),
      to: new Date('2026-03-06T00:00:00.000Z'),
    });
  });

  it.each(['2026-02-30', '2026-04-31', '2026-13-01', 'today', ''])(
    'rejects %j, which is not a real day',
    (week) => {
      expect(() => pullRequestFilterOf(ofWeek(week))).toThrow(
        InvalidPullRequestFilterError,
      );
    },
  );
});
