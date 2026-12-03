import { SpendSources } from '@insights/infrastructure/acl/spend-sources.adapter';
import { describe, expect, it } from 'vitest';

const sources = new SpendSources({
  purposeOf: async (requester) =>
    requester.id === 'session_stack' ? 'change-review.change-stack' : null,
});

const requester = (owner: string, kind: string, id = 'requester_1') => ({
  owner,
  kind,
  id,
  token: null,
  team: 'team_1',
});

describe('SpendSources', () => {
  it('names a run by the purpose its owner names for it', async () => {
    expect(
      await sources.sourceOf(requester('assist', 'session', 'session_stack')),
    ).toBe('assist.change-review.change-stack');
  });

  it('names a run whose owner names no purpose by its requester', async () => {
    expect(
      await sources.sourceOf(requester('assist', 'session', 'session_gone')),
    ).toBe('assist.session');
    expect(await sources.sourceOf(requester('replays', 'search'))).toBe(
      'replays.search',
    );
  });
});
