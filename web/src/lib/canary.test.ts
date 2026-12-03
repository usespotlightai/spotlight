import { describe, expect, it } from 'vitest';

import type { CanaryGuardResponseDto, CanaryResponseDto } from '@/lib/api';
import {
  guardLabel,
  guardStanding,
  latestCanaryOf,
  marginLabel,
  rateOf,
  signedPoints,
  spendLabel,
} from '@/lib/canary';
import { partial } from '@/test/partial';

const guard = (lower: number, upper: number): CanaryGuardResponseDto =>
  partial<CanaryGuardResponseDto>({ guard: 'check-failed', lower, upper });

const canary = (implemented: Partial<CanaryResponseDto>): CanaryResponseDto =>
  partial<CanaryResponseDto>({
    margin: 0.05,
    ceiling: 10,
    currency: 'USD',
    extraCost: null,
    extraCostAtLeast: null,
    ...implemented,
  });

describe('guardStanding', () => {
  it('is no worse once the upper bound is under the margin', () => {
    expect(guardStanding(guard(-0.2, 0.04), 0.05)).toBe('no-worse');
  });

  it('is worse once the lower bound is over the margin', () => {
    expect(guardStanding(guard(0.06, 0.3), 0.05)).toBe('worse');
  });

  it('stays open while a bound equals the margin', () => {
    expect(guardStanding(guard(-0.1, 0.05), 0.05)).toBe('open');
    expect(guardStanding(guard(0.05, 0.2), 0.05)).toBe('open');
  });
});

describe('latestCanaryOf', () => {
  it('picks the station’s canary that started last, in any order', () => {
    const older = canary({
      canaryId: 'older',
      stationId: 'station_1',
      startedAt: '2026-11-01T09:00:00.000Z',
    });
    const newer = canary({
      canaryId: 'newer',
      stationId: 'station_1',
      startedAt: '2026-12-01T09:00:00.000Z',
    });
    const elsewhere = canary({
      canaryId: 'elsewhere',
      stationId: 'station_2',
      startedAt: '2026-12-02T09:00:00.000Z',
    });

    expect(latestCanaryOf([older, elsewhere, newer], 'station_1')).toBe(newer);
    expect(latestCanaryOf([newer, older], 'station_1')).toBe(newer);
    expect(latestCanaryOf([elsewhere], 'station_1')).toBeUndefined();
  });
});

describe('labels', () => {
  it('reads a rate with no runs as a dash', () => {
    expect(rateOf({ count: 0, of: 0 })).toBe('–');
  });

  it('keeps one decimal of a point in the margin and differences', () => {
    expect(marginLabel(canary({ margin: 0.025 }))).toBe('2.5 pts');
    expect(signedPoints(0.025)).toBe('+2.5 pts');
  });

  it('names where the pattern guard comes from', () => {
    const pattern = partial<CanaryGuardResponseDto>({ guard: 'pattern' });

    expect(guardLabel(pattern, 'corrections')).toBe(
      'Showed the pattern, by corrections',
    );
    expect(guardLabel(pattern, null)).toBe('Showed the pattern');
  });
});

describe('spendLabel', () => {
  it('reads the spend the cost verdict uses against the ceiling', () => {
    expect(spendLabel(canary({ extraCost: 8, extraCostAtLeast: 10.5 }))).toBe(
      'at least 10.50 of 10.00 USD, estimated 8.00',
    );
  });

  it('reads the estimate alone while there is no lower bound', () => {
    expect(spendLabel(canary({ extraCost: 1 }))).toBe(
      'estimated 1.00 of 10.00 USD',
    );
  });

  it('reads nothing before any run is costed', () => {
    expect(spendLabel(canary({}))).toBeNull();
  });
});
