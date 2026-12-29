import { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import { CronRoutineCalendar } from '@agents/infrastructure/calendar/cron-routine-calendar';
import { AgentCompiler } from '@agents/infrastructure/compilers/agent.compile';
import { describe, expect, it } from 'vitest';

const NO_TIME_ZONE =
  'must name a known time zone in timezone, as in Europe/Luxembourg. Leave timezone out for UTC';

const reasonsFor = (routine: { cron: string; timezone?: string }) => {
  const read = new AgentCompiler(
    { known: () => [], usableIn: () => Promise.resolve([]) },
    new CronRoutineCalendar(),
  ).compile({
    key: 'juno',
    name: 'Juno',
    routines: [{ key: 'morning', instruction: 'Look at main.', ...routine }],
  });

  return read.ok ? [] : read.problems.map(({ reason }) => reason);
};

describe('AgentCompiler', () => {
  it.each(['', '  ', 'Mars/Base'])(
    'names the time zone, and not the schedule, when the zone is "%s"',
    (timezone) => {
      expect(reasonsFor({ cron: '0 8 * * 1-5', timezone })).toEqual([
        NO_TIME_ZONE,
      ]);
      expect(reasonsFor({ cron: 'soon', timezone })).toEqual([NO_TIME_ZONE]);
      expect(() =>
        RoutineTrigger.schedule(
          { cron: '0 8 * * 1-5', timezone },
          new CronRoutineCalendar(),
        ),
      ).toThrow(expect.objectContaining({ field: ['timezone'] }));
    },
  );

  it('names the schedule when only that is wrong', () => {
    expect(reasonsFor({ cron: '0 8 * *' })).toEqual([
      expect.stringMatching(/^isn’t a valid schedule/),
    ]);
  });

  it('takes a routine without a time zone', () => {
    expect(reasonsFor({ cron: '0 8 * * 1-5' })).toEqual([]);
  });
});
