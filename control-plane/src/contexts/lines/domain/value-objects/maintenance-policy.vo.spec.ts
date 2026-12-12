import { CANARY_TERMS_FOR_SPECS } from '@lines/application/ports/canary-terms.fake-spec';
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

describe('the slots of a line', () => {
  it('keeps 2 maintenance tasks and 1 station search open at once apart, unless the line says otherwise, a line stored before the setting included (DOP-7)', () => {
    expect(MaintenancePolicy.withDefaults({})).toMatchObject({
      maxOpen: 2,
      searchMaxOpen: 1,
    });
    expect(
      MaintenancePolicy.withDefaults({ maxOpen: 3, searchMaxOpen: 2 }),
    ).toMatchObject({ maxOpen: 3, searchMaxOpen: 2 });
  });

  it('refuses a number of open searches that is not a whole number from 1 to 20', () => {
    for (const searchMaxOpen of [0, 21, 1.5]) {
      expect(() => MaintenancePolicy.withDefaults({ searchMaxOpen })).toThrow(
        new InvalidMaintenancePolicyError(
          'searchMaxOpen',
          'must be a whole number from 1 to 20',
        ),
      );
    }
  });

  it('differs from one with other open searches', () => {
    expect(
      MaintenancePolicy.withDefaults({ searchMaxOpen: 2 }).equals(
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

  it('refuses a share that is not a share of tasks, a margin outside (0, 0.25], a harm margin under the margin or over 0.25 and a window it cannot read', () => {
    for (const canary of [
      { share: 0 },
      { share: 1 },
      { margin: 0 },
      { margin: 0.3 },
      { harmMargin: 0.04 },
      { harmMargin: 0.3 },
      { window: 'a fortnight' },
    ]) {
      expect(() => MaintenancePolicy.withDefaults({ canary })).toThrow(
        InvalidMaintenancePolicyError,
      );
    }
  });

  it('reads a stored pass back as written: only compiling a line checks it against the terms', () => {
    expect(
      MaintenancePolicy.withDefaults({ canary: { onPass: 'deploy' } }).canary
        .onPass,
    ).toBe('deploy');
  });

  it('checks the share and pass against the canary terms replays publishes, not its own copy', () => {
    for (const canary of [
      { share: 0.1 },
      { share: 0.6 },
      { onPass: 'deploy' },
    ]) {
      expect(() =>
        CanaryPolicy.withDefaults(canary).checkedUnder(CANARY_TERMS_FOR_SPECS),
      ).toThrow(InvalidMaintenancePolicyError);
    }
    expect(() =>
      CanaryPolicy.withDefaults({ share: 0.6 }).checkedUnder(
        CANARY_TERMS_FOR_SPECS,
      ),
    ).toThrow('Maintenance canary share must be from 0.2 to 0.5.');
    expect(() =>
      CanaryPolicy.withDefaults({ onPass: 'deploy' }).checkedUnder(
        CANARY_TERMS_FOR_SPECS,
      ),
    ).toThrow('Maintenance canary onPass must be one of suggest, merge.');

    const wider = {
      passes: ['suggest', 'merge', 'deploy'],
      share: { least: 0.1, most: 0.6 },
    };

    expect(
      CanaryPolicy.withDefaults({ share: 0.6, onPass: 'deploy' })
        .checkedUnder(wider)
        .toPrimitives(),
    ).toMatchObject({ share: 0.6, onPass: 'deploy' });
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

describe('how a line files its patterns (DOP-1)', () => {
  it('files by itself when left out, and takes the line’s own default instead', () => {
    const leftOut = MaintenancePolicy.withDefaults({ maxOpen: 3 });

    expect(leftOut.file).toBe('automatic');
    expect(leftOut.filingByDefault('ask')).toMatchObject({
      file: 'ask',
      maxOpen: 3,
    });
  });

  it('keeps a written file whatever the line’s default', () => {
    expect(
      MaintenancePolicy.withDefaults({ file: 'automatic' }).filingByDefault(
        'ask',
      ).file,
    ).toBe('automatic');
    expect(
      MaintenancePolicy.withDefaults({ file: 'ask' }).filingByDefault(
        'automatic',
      ).file,
    ).toBe('ask');
  });
});
