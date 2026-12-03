import { CONFIG_PULL_REQUEST_LIFECYCLE } from '@replays/domain/lifecycles/config-pull-request.lifecycle';
import { describe, expect, it } from 'vitest';

describe('CONFIG_PULL_REQUEST_LIFECYCLE', () => {
  it('ends only once merged or failed', () => {
    expect(CONFIG_PULL_REQUEST_LIFECYCLE.terminal).toEqual([
      'merged',
      'failed',
    ]);
  });

  it('reopens or merges a closed pull request on the code host', () => {
    expect(CONFIG_PULL_REQUEST_LIFECYCLE.eventsFrom('closed')).toEqual([
      'mergeOnHost',
      'reopen',
    ]);
  });
});
