import { describe, expect, it } from 'vitest';

import type { CanaryGuardResponseDto, CanaryResponseDto } from '@/lib/api';
import {
  guardLabel,
  guardStanding,
  canaryTerms,
  canaryVerdict,
  changeNote,
  latestCanaryOf,
  rateOf,
  signedPoints,
  spendLine,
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

  it('keeps one decimal of a point, with a true minus sign', () => {
    expect(signedPoints(0.025)).toBe('+2.5 pts');
    expect(signedPoints(-0.117)).toBe('\u221211.7 pts');
    expect(signedPoints(0)).toBe('0 pts');
    expect(changeNote(canary({ margin: 0.025 }))).toContain(
      'exceeds 2.5 points',
    );
  });

  it('names where the pattern guard comes from', () => {
    const pattern = partial<CanaryGuardResponseDto>({ guard: 'pattern' });

    expect(guardLabel(pattern, 'corrections')).toBe(
      'Pattern detected through corrections',
    );
    expect(guardLabel(pattern, null)).toBe('Showed the pattern');
  });
});

describe('spendLine', () => {
  it('reads the estimate, then the lower bound the cost verdict uses, then the limit', () => {
    expect(spendLine(canary({ extraCost: 11.2, extraCostAtLeast: 10.6 }))).toBe(
      'Extra spend on the new config: about $11.20, at least $10.60. The limit is $10.00.',
    );
  });

  it('reads the estimate alone while there is no lower bound', () => {
    expect(spendLine(canary({ extraCost: 1 }))).toBe(
      'Extra spend on the new config: about $1.00. The limit is $10.00.',
    );
  });

  it('reads nothing before any run is costed', () => {
    expect(spendLine(canary({}))).toBeNull();
  });
});

describe('canaryVerdict', () => {
  const running = canary({
    state: 'running',
    share: 0.3,
    startedAt: '2026-12-01T09:00:00.000Z',
    decidableBy: '2026-12-11T09:00:00.000Z',
    endedAt: null,
    ending: null,
    confidence: null,
    guards: [guard(-0.2, 0.04)],
  });

  it('says how a running canary stands so far, and when it should decide', () => {
    expect(canaryVerdict(running)).toEqual({
      headline: 'Running on 30% of tasks',
      detail:
        'All guards currently match or beat the live configuration. Expected decision by Dec 11.',
    });
    expect(
      canaryVerdict({ ...running, guards: [guard(0.06, 0.3)] }).detail,
    ).toMatch(
      /^At least one guard is performing worse than the live configuration\./,
    );
    expect(canaryVerdict({ ...running, guards: [] }).detail).toMatch(
      /^No runs have settled yet\./,
    );
  });

  it('says when an ended canary ended, after how long, and why', () => {
    expect(
      canaryVerdict({
        ...running,
        state: 'stopped',
        endedAt: '2026-12-02T09:00:00.000Z',
        ending: 'stopped-by-person',
      }),
    ).toEqual({
      headline: 'Stopped on Dec 2, after 1 day on 30% of tasks',
      detail: 'A person stopped it.',
    });
  });
});

describe('canaryTerms', () => {
  it('says a pass merges the pull request only while the live config is the one compared with', () => {
    expect(
      canaryTerms(
        canary({
          aim: 'no-worse',
          onPass: 'merge',
          approvedBy: 'person:user_1',
        }),
      ),
    ).toContain(
      'If the test passes, Spotlight merges the pull request unless the live configuration has changed.',
    );
  });
});
