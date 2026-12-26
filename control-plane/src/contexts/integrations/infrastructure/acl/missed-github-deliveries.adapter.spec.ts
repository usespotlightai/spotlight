import type { MissedHookDeliveriesPort } from '@github/application/ports/missed-hook-deliveries.port';
import { MissedGitHubDeliveries } from '@integrations/infrastructure/acl/missed-github-deliveries.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

describe('MissedGitHubDeliveries', () => {
  it('names each delivery that failed, and each that another server answered, with its attempt', () => {
    const deliveries = new MissedGitHubDeliveries(
      partial<MissedHookDeliveriesPort>({
        missed: () => [{ guid: 'delivery-1', attemptId: '7' }],
        answered: () => [{ guid: 'delivery-2', attemptId: '9' }],
      }),
    );

    expect(deliveries.missed()).toEqual([{ id: 'delivery-1', attempt: '7' }]);
    expect(deliveries.answered()).toEqual([{ id: 'delivery-2', attempt: '9' }]);
  });

  it('reads the request of the attempt that was missed, with the bytes its signature is checked on', async () => {
    const request = {
      headers: { 'x-github-event': 'issue_comment' },
      body: { action: 'created' },
      raw: Buffer.from('{"action":"created"}'),
    };
    const requestOf = vi.fn(async () => request);
    const deliveries = new MissedGitHubDeliveries(
      partial<MissedHookDeliveriesPort>({
        missed: () => [
          { guid: 'delivery-1', attemptId: '7' },
          { guid: 'delivery-2', attemptId: '9' },
        ],
        requestOf,
      }),
    );
    const [, second] = deliveries.missed();

    const { headers, raw, read } = await deliveries.read(second);

    expect({ headers, raw, body: read() }).toEqual(request);
    expect(requestOf).toHaveBeenCalledWith({
      guid: 'delivery-2',
      attemptId: '9',
    });
  });
});
