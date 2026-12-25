import { OperationFilter } from '@integrations/domain/value-objects/operation-filter.vo';
import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { describe, expect, it } from 'vitest';

describe('OperationFilter', () => {
  it('lets everything through when it names nothing', () => {
    expect(OperationFilter.of({}).matches('delete-pet')).toBe(true);
  });

  it('lets through what it includes, less what it excludes', () => {
    const filter = OperationFilter.of({
      include: ['*pet*', 'get-inventory'],
      exclude: ['delete-*'],
    });

    expect(filter.matches('find-pets-by-status')).toBe(true);
    expect(filter.matches('get-inventory')).toBe(true);
    expect(filter.matches('delete-pet')).toBe(false);
    expect(filter.matches('get-order')).toBe(false);
  });

  it('matches a whole name, where * matches any run of letters', () => {
    expect(OperationFilter.of({ include: ['pet'] }).matches('get-pet')).toBe(
      false,
    );
    expect(OperationFilter.of({ include: ['*pet'] }).matches('get-pet')).toBe(
      true,
    );
  });

  it.each([
    ['a*a', 'a', false],
    ['a*a', 'aa', true],
    ['*a*b*', 'ba', false],
    ['*a*b*', 'xaxbx', true],
    ['get-*-pet', 'get-pet', false],
    ['get**pet', 'get-pet', true],
    ['*', 'get-pet', true],
    ['*issue*issue', 'issue', false],
    ['*-by-id', 'get-by-id-by-id', true],
  ])('takes %s for %s: %s', (glob, name, matched) => {
    expect(OperationFilter.of({ include: [glob] }).matches(name)).toBe(matched);
  });

  it('answers without holding everything else up, however many * a pattern has', () => {
    const filter = OperationFilter.of({ include: [`${'*a'.repeat(5)}*c`] });
    const name = `${'a'.repeat(127)}b`;

    expect(cpuMsOf(() => filter.matches(name))).toBeLessThan(LINEAR_WITHIN_MS);
  });

  it('rejects a pattern that could never match a tool name', () => {
    expect(() => OperationFilter.of({ include: ['Pet.*'] })).toThrow(
      /lowercase words joined by dashes/,
    );
  });
});
