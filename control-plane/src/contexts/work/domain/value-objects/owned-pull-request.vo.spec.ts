import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { OwnedPullRequest } from '@work/domain/value-objects/owned-pull-request.vo';
import { describe, expect, it } from 'vitest';

const API = PullRequestUrl.of('https://github.com/acme/api/pull/7');
const NOW = new Date('2026-11-11T10:00:00.000Z');

describe('OwnedPullRequest', () => {
  it('is stored state nobody can load when it merged and never closed', () => {
    expect(() => OwnedPullRequest.of(API, NOW, null, false, true)).toThrow(
      InconsistentStateError,
    );
    expect(OwnedPullRequest.of(API, NOW, NOW, false, true).merged).toBe(true);
  });
});
