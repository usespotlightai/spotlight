import {
  replacedBy,
  repositoryBranchOf,
} from '@github/domain/services/pull-request-branch';
import { describe, expect, it } from 'vitest';

describe('repositoryBranchOf', () => {
  it.each([
    ['a branch of the repository', 7, 'fix/retry'],
    ['a branch of a fork', 8, null],
    ['a branch of a fork that is gone', null, null],
    ['a head whose repository GitHub did not say', undefined, 'fix/retry'],
  ])('reads %s', (_head, repository, branch) => {
    expect(repositoryBranchOf({ ref: 'fix/retry', repository }, 7)).toBe(
      branch,
    );
  });
});

describe('replacedBy', () => {
  it.each([
    ['another commit is the latest', 'def4567', true],
    ['it is the latest itself', 'abc1234', false],
    ['the branch is gone', null, false],
  ])(
    'says whether a commit was replaced when %s',
    (_when, latest, replaced) => {
      expect(replacedBy(latest, 'abc1234')).toBe(replaced);
    },
  );
});
