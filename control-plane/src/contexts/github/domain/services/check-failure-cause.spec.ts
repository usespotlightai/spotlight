import {
  checkFailureCauseOf,
  failedOnInfrastructure,
} from '@github/domain/services/check-failure-cause';
import { describe, expect, it } from 'vitest';

describe('checkFailureCauseOf', () => {
  it('lays a check GitHub ended before it started on its infrastructure', () => {
    expect(checkFailureCauseOf({ kind: 'not-started' })).toBe('infrastructure');
  });

  it('lays a check that ran no step on its infrastructure', () => {
    expect(checkFailureCauseOf({ kind: 'ran', steps: 0 })).toBe(
      'infrastructure',
    );
  });

  it('lays a check that ran a step on the code', () => {
    expect(checkFailureCauseOf({ kind: 'ran', steps: 1 })).toBe('code');
  });

  it('lays a check whose start it could not read on the code', () => {
    expect(checkFailureCauseOf({ kind: 'unread' })).toBe('code');
  });
});

describe('failedOnInfrastructure', () => {
  it('holds when every check failed before it ran a step', () => {
    expect(
      failedOnInfrastructure([
        { kind: 'ran', steps: 0 },
        { kind: 'not-started' },
      ]),
    ).toBe(true);
  });

  it('does not hold when one check ran a step', () => {
    expect(
      failedOnInfrastructure([
        { kind: 'ran', steps: 0 },
        { kind: 'ran', steps: 3 },
      ]),
    ).toBe(false);
  });

  it('does not hold with no failed check', () => {
    expect(failedOnInfrastructure([])).toBe(false);
  });
});
