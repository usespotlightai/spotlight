import { CronRoutineCalendar } from '@agents/infrastructure/calendar/cron-routine-calendar';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('CronRoutineCalendar', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(['UTC', 'Europe/Luxembourg', 'America/New_York'])(
    'takes the hours of the routine’s own time zone on a server in %s',
    (server) => {
      vi.stubEnv('TZ', server);
      const calendar = new CronRoutineCalendar();

      expect(
        ['2026-01-05T12:00:00Z', '2026-07-06T12:00:00Z'].map((from) =>
          calendar
            .nextAfter('0 9 * * 1-5', 'Europe/Luxembourg', new Date(from))
            .toISOString(),
        ),
      ).toEqual(['2026-01-06T08:00:00.000Z', '2026-07-07T07:00:00.000Z']);
    },
  );
});
