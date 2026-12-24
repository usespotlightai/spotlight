import { heardOnlyFromMembers } from '@github/domain/services/pull-request-activity-policy';
import { describe, expect, it } from 'vitest';

describe('heardOnlyFromMembers', () => {
  it.each(['commented', 'changes-requested'] as const)(
    'hears %s only from members',
    (activity) => {
      expect(heardOnlyFromMembers(activity, 'stranger', 'octocat')).toBe(true);
    },
  );

  it('hears whoever opened the pull request, in any case of the login', () => {
    expect(heardOnlyFromMembers('commented', 'Octocat', 'octocat')).toBe(false);
  });

  it('takes nobody known for the author', () => {
    expect(heardOnlyFromMembers('commented', null, null)).toBe(true);
  });

  it('leaves what is not speech alone', () => {
    expect(heardOnlyFromMembers('merged', 'stranger', 'octocat')).toBe(false);
  });
});
