import {
  isKeptAmong,
  storeKeptFor,
  storesKeptBy,
} from '@runners/domain/services/stores-kept';
import { WorkingCopyStore } from '@runners/domain/value-objects/working-copy-store.vo';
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

describe('storeKeptFor', () => {
  const holder = (base: string | null, isDeleted = false) => ({
    isDeleted,
    workingCopies:
      base === null ? null : WorkingCopyStore.of({ store: 'pando-eu', base }),
  });

  it('takes the store and base of the host’s pool before those of its trust', () => {
    expect(storeKeptFor(holder('base-p'), holder('base-t'))?.base?.value).toBe(
      'base-p',
    );
    expect(storeKeptFor(null, holder('base-t'))?.base?.value).toBe('base-t');
  });

  it('takes none from a deleted pool or trust, one that keeps none, or no holder', () => {
    expect(storeKeptFor(holder('base-p', true), holder('base-t'))).toBeNull();
    expect(storeKeptFor(holder(null), null)).toBeNull();
    expect(storeKeptFor(null, null)).toBeNull();
  });
});
