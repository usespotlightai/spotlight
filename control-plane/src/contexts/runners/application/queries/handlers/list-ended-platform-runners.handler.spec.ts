import type { EndedPlatformRunnersPort } from '@runners/application/ports/ended-platform-runners.port';
import { ListEndedPlatformRunnersHandler } from '@runners/application/queries/handlers/list-ended-platform-runners.handler';
import { ListEndedPlatformRunnersQuery } from '@runners/application/queries/list-ended-platform-runners.query';
import { describe, expect, it, vi } from 'vitest';

const SINCE = new Date('2026-12-22T00:00:00.000Z');
const UNTIL = new Date('2026-12-23T00:00:00.000Z');

describe('ListEndedPlatformRunnersHandler', () => {
  it('gives one page of the runners that ended in the window, with their times', async () => {
    const list = vi.fn<EndedPlatformRunnersPort['list']>(async () => ({
      items: [
        {
          runnerId: 'runner_1',
          workspaceId: 'ws_1',
          startedAt: new Date('2026-12-22T09:00:00.000Z'),
          claimedAt: null,
          endedAt: new Date('2026-12-22T09:05:00.000Z'),
        },
      ],
      next: 'more',
    }));

    await expect(
      new ListEndedPlatformRunnersHandler({ list }).execute(
        new ListEndedPlatformRunnersQuery(SINCE, UNTIL, 'cursor', 20),
      ),
    ).resolves.toEqual({
      items: [
        {
          runnerId: 'runner_1',
          workspaceId: 'ws_1',
          startedAt: '2026-12-22T09:00:00.000Z',
          claimedAt: null,
          endedAt: '2026-12-22T09:05:00.000Z',
        },
      ],
      next: 'more',
    });
    expect(list).toHaveBeenCalledWith({
      since: SINCE,
      until: UNTIL,
      after: 'cursor',
      limit: 20,
    });
  });
});
