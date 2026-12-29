import { hostOutageWords } from '@work/application/rendering/host-outage-notice';
import { describe, expect, it } from 'vitest';

describe('hostOutageWords', () => {
  it('names the only offline host of a pool, and offers to start a host, add one, or delete the pool', () => {
    expect(
      hostOutageWords({
        source: 'pool',
        sourceKey: 'default',
        hosts: ['dev-host'],
      }),
    ).toEqual({
      headline: 'dev-host, the only host of the pool default, is offline',
      points: [
        'Queued chats and runs that need these hosts wait until one comes back.',
        'Start a host, add another one, or delete the pool if you no longer use it. This notice resolves itself once a host reports in, once the pool is deleted, or once its last host is deleted or moved to another pool or trust within a day of its last report.',
      ],
    });
  });

  it('counts the hosts of a trust, and offers to delete the trust', () => {
    const words = hostOutageWords({
      source: 'trust',
      sourceKey: null,
      hosts: ['dev-host', 'ci-host'],
    });

    expect(words.headline).toBe('All 2 hosts of its trust are offline');
    expect(words.points[1]).toContain(
      'or delete the trust if you no longer use it. This notice resolves itself once a host reports in, once the trust is deleted, or once its last host is deleted or moved to another pool or trust within a day of its last report.',
    );
  });
});
