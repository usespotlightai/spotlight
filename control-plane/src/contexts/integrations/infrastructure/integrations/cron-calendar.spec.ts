import { cronCalendar } from '@integrations/infrastructure/integrations/cron-calendar';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('cronCalendar', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it.each(['UTC', 'Europe/Luxembourg', 'Australia/Sydney', 'Asia/Kathmandu'])(
    'counts in UTC on a server in %s',
    (server) => {
      vi.stubEnv('TZ', server);

      expect(
        ['2026-01-05T12:00:00Z', '2026-07-06T12:00:00Z'].map((from) =>
          cronCalendar.nextAfter('0 9 * * *', new Date(from)).toISOString(),
        ),
      ).toEqual(['2026-01-06T09:00:00.000Z', '2026-07-07T09:00:00.000Z']);
    },
  );

  // It is asked in January, when the clocks of Sydney are still on summer time.
  it('goes on when the clocks of its server go back', () => {
    vi.stubEnv('TZ', 'Australia/Sydney');
    vi.useFakeTimers({
      now: Date.parse('2026-01-05T12:00:00Z'),
      toFake: ['Date'],
    });

    expect(
      cronCalendar
        .nextAfter('*/15 * * * *', new Date('2026-04-04T16:00:00Z'))
        .toISOString(),
    ).toBe('2026-04-04T16:15:00.000Z');
  });
});
