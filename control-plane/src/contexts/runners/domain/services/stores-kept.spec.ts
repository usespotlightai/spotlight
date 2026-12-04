import {
  isKeptAmong,
  storesKeptBy,
} from '@runners/domain/services/stores-kept';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { describe, expect, it } from 'vitest';

const keeper = (store: string | null, isDeleted = false) => ({
  isDeleted,
  keeps: store === null ? null : WorkingCopyStoreName.of(store),
});

describe('storesKeptBy', () => {
  it('names each store once that a pool or trust keeps', () => {
    expect(
      storesKeptBy([
        keeper('pando-eu'),
        keeper(null),
        keeper('pando-eu'),
        keeper('pando-us'),
      ]).map((each) => each.value),
    ).toEqual(['pando-eu', 'pando-us']);
  });

  it('names no store that only a deleted pool or trust keeps', () => {
    expect(storesKeptBy([keeper('pando-eu', true)])).toEqual([]);
  });
});

describe('isKeptAmong', () => {
  const kept = [WorkingCopyStoreName.of('pando-eu')];

  it('finds a store that a pool or trust keeps, and no other', () => {
    expect(isKeptAmong(WorkingCopyStoreName.of('pando-eu'), kept)).toBe(true);
    expect(isKeptAmong(WorkingCopyStoreName.of('pando-us'), kept)).toBe(false);
  });
});
