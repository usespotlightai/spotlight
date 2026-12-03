import { InvalidMaintenancePolicyError } from '@lines/domain/exceptions/invalid-maintenance-policy.error';
import { CanaryPolicy } from '@lines/domain/value-objects/canary-policy.vo';
import { MaintenancePolicy } from '@lines/domain/value-objects/maintenance-policy.vo';
import { describe, expect, it } from 'vitest';

describe('the maintenance policy of a line', () => {
  it('searches by itself unless the line says to ask, a line stored before the setting included', () => {
    expect(MaintenancePolicy.withDefaults({}).search).toBe('automatic');
    expect(
      MaintenancePolicy.withDefaults({
        enabled: true,
        station: null,
        maxOpen: 2,
        file: 'automatic',
      }).search,
    ).toBe('automatic');
    expect(MaintenancePolicy.withDefaults({ search: 'ask' }).search).toBe(
      'ask',
    );
  });

  it('refuses a search setting other than ask or automatic', () => {
    expect(() => MaintenancePolicy.withDefaults({ search: 'always' })).toThrow(
      new InvalidMaintenancePolicyError(
        'search',
        'must be one of ask, automatic',
      ),
    );
  });

  it('differs from one that searches otherwise', () => {
    expect(
      MaintenancePolicy.withDefaults({ search: 'ask' }).equals(
        MaintenancePolicy.withDefaults({}),
      ),
    ).toBe(false);
  });
});

describe('the canary of a line', () => {
  it('tries an approved config on 30% of tasks for 14 days at a 0.05 margin and at most 0.10 of harm, and suggests the merge, unless the line says otherwise', () => {
    const canary = MaintenancePolicy.withDefaults({}).canary;

    expect(canary.toPrimitives()).toEqual({
      enabled: true,
      share: 0.3,
      window: '14d',
      margin: 0.05,
      harmMargin: 0.1,
      onPass: 'suggest',
    });
    expect(
      MaintenancePolicy.withDefaults({ canary: { margin: 0.15 } }).canary
        .harmMargin,
    ).toBe(0.15);
    expect(
      MaintenancePolicy.withDefaults({
        canary: { enabled: false, share: 0.5, onPass: 'merge' },
      }).canary.toPrimitives(),
    ).toMatchObject({ enabled: false, share: 0.5, onPass: 'merge' });
  });

  it('refuses a share outside 20% to 50%, a margin outside (0, 0.25], a harm margin under the margin or over 0.25, a window it cannot read and an unknown pass', () => {
    for (const canary of [
      { share: 0.1 },
      { share: 0.6 },
      { margin: 0 },
      { margin: 0.3 },
      { harmMargin: 0.04 },
      { harmMargin: 0.3 },
      { window: 'a fortnight' },
      { onPass: 'deploy' },
    ]) {
      expect(() => MaintenancePolicy.withDefaults({ canary })).toThrow(
        InvalidMaintenancePolicyError,
      );
    }
  });

  it('differs from a line that tries configs otherwise', () => {
    expect(
      MaintenancePolicy.withDefaults({ canary: { share: 0.4 } }).equals(
        MaintenancePolicy.withDefaults({}),
      ),
    ).toBe(false);
    expect(
      CanaryPolicy.withDefaults({ share: 0.3 }).equals(CanaryPolicy.DEFAULT),
    ).toBe(true);
  });
});
