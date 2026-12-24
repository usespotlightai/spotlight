import { requiresMembership } from '@github/domain/services/pull-request-activity-policy';
import { describe, expect, it } from 'vitest';

const by = (login: string | null, repositoryIsPrivate = false) => ({
  login,
  repositoryIsPrivate,
});

describe('requiresMembership', () => {
  it.each(['commented', 'changes-requested'] as const)(
    'asks for it on a public repository (%s)',
    (activity) => {
      expect(requiresMembership(activity, by('stranger'), 'octocat')).toBe(
        true,
      );
    },
  );

  it('does not ask on a private repository, where only people with access can comment', () => {
    expect(
      requiresMembership('commented', by('stranger', true), 'octocat'),
    ).toBe(false);
  });

  it('does not ask whoever opened the pull request, in any case of the login', () => {
    expect(requiresMembership('commented', by('Octocat'), 'octocat')).toBe(
      false,
    );
  });

  it('takes nobody known for the author', () => {
    expect(requiresMembership('commented', by(null), null)).toBe(true);
  });

  it('does not ask for what is no comment', () => {
    expect(requiresMembership('merged', by('stranger'), 'octocat')).toBe(false);
  });
});
