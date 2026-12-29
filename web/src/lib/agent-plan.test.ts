import { describe, expect, it } from 'vitest';

import { type AgentPlan, cronWords, whenOf } from '@/lib/agent-plan';

const plan = (over: Partial<AgentPlan>): AgentPlan => ({
  id: 'routine_1',
  title: 'Look at the flaky tests',
  instruction: 'Look at the flaky tests.',
  at: null,
  cron: null,
  on: null,
  timezone: 'Europe/Luxembourg',
  place: { kind: 'main', chatId: null },
  state: 'active',
  by: { kind: 'agent', id: null },
  nextDueAt: null,
  ...over,
});

describe('cronWords', () => {
  it.each([
    ['0 9 * * 1-5', 'Weekdays at 9:00 AM'],
    ['0 9 * * MON-FRI', 'Weekdays at 9:00 AM'],
    ['30 17 * * *', 'Every day at 5:30 PM'],
    ['0 9 * * 1', 'Monday at 9:00 AM'],
    ['0 9 * * 1,thu', 'Monday and Thursday at 9:00 AM'],
    ['0 9 * * 7', 'Sunday at 9:00 AM'],
    ['0 8 1 * *', 'Day 1 of each month at 8:00 AM'],
    ['15 * * * *', 'Every hour'],
    ['0 */4 * * *', 'Every 4 hours'],
    ['*/30 * * * *', 'Every 30 minutes'],
  ])('says when "%s" is due', (cron, words) => {
    expect(cronWords(cron)).toBe(words);
  });

  it.each(['0 9 * 3 *', '0 9,17 * * *', '0 9 1 * 1', '0 9 * * 1-3', 'soon'])(
    'does not guess at "%s"',
    (cron) => {
      expect(cronWords(cron)).toBeNull();
    },
  );
});

describe('whenOf', () => {
  it('names the time zone only where it is not the zone of the reader', () => {
    const weekdays = plan({ cron: '0 9 * * 1-5' });

    expect(whenOf(weekdays, 'Europe/Luxembourg')).toBe('Weekdays at 9:00 AM');
    expect(whenOf(weekdays, 'America/New_York')).toBe(
      'Weekdays at 9:00 AM, Luxembourg time',
    );
  });

  it('says when an unusual one is due next', () => {
    expect(
      whenOf(
        plan({ cron: '0 9,17 * * *', nextDueAt: '2026-03-04T09:00:00' }),
        'Europe/Luxembourg',
      ),
    ).toBe('Next on Mar 4, 9:00 AM');
    expect(whenOf(plan({ cron: '0 9,17 * * *' }), 'UTC')).toBe('Repeats');
  });

  it('says when a follow-up is due', () => {
    expect(whenOf(plan({ at: '2026-03-04T09:00:00' }), 'UTC')).toBe(
      'Mar 4, 9:00 AM',
    );
  });
});
