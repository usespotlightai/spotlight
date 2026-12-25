import { toolWordsOf } from '@integrations/infrastructure/specs/operation-record';
import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { describe, expect, it } from 'vitest';

describe('the words of an operation’s name', () => {
  it('starts a word at each capital, and keeps an abbreviation together', () => {
    expect(
      ['listPullRequests', 'getHTTPServer', 'parseURL', 'ABCd', 'aB2C'].map(
        toolWordsOf,
      ),
    ).toEqual([
      'list-pull-requests',
      'get-http-server',
      'parse-url',
      'ab-cd',
      'a-b2-c',
    ]);
  });

  it('is found quickly in a long name of capitals', () => {
    expect(cpuMsOf(() => toolWordsOf('A'.repeat(200_000)))).toBeLessThan(
      LINEAR_WITHIN_MS,
    );
  });
});
