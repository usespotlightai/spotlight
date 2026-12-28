import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { dayOf, sameDay } from '@/lib/day';
import { t } from '@/lib/i18n';

const local = (...at: [number, number, number, number, number]): string =>
  new Date(...at).toISOString();

describe('day', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 11, 28, 0, 5) });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('ends at midnight where the reader is', () => {
    const late = local(2026, 11, 27, 23, 59);
    const early = local(2026, 11, 28, 0, 1);

    expect(sameDay(late, early)).toBe(false);
    expect(dayOf(early)).toBe(t('shared.dayMarker.today'));
    expect(dayOf(late)).not.toBe(t('shared.dayMarker.today'));
  });

  it('has its year only where it is not this one', () => {
    expect(dayOf(local(2026, 0, 3, 9, 0))).not.toContain('2026');
    expect(dayOf(local(2025, 11, 28, 9, 0))).toContain('2025');
  });
});
