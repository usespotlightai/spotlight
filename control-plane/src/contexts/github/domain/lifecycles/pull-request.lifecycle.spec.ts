import { PULL_REQUEST_LIFECYCLE } from '@github/domain/lifecycles/pull-request.lifecycle';
import { describe, expect, it } from 'vitest';

describe('PULL_REQUEST_LIFECYCLE', () => {
  it('keeps a merged pull request merged', () => {
    expect(PULL_REQUEST_LIFECYCLE.terminal).toEqual(['merged']);
  });

  it('reopens only a closed pull request', () => {
    expect(PULL_REQUEST_LIFECYCLE.can('reopen', 'closed')).toBe(true);
    expect(PULL_REQUEST_LIFECYCLE.can('reopen', 'merged')).toBe(false);
  });

  it('takes a merge of a pull request it holds as closed', () => {
    expect(PULL_REQUEST_LIFECYCLE.next('merge', 'closed')).toBe('merged');
  });
});
