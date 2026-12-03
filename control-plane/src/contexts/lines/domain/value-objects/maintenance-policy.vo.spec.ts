import { InvalidMaintenancePolicyError } from '@lines/domain/exceptions/invalid-maintenance-policy.error';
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
