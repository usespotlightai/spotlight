import {
  sameWorkingCopyStore,
  WorkingCopyStore,
} from '@runners/domain/value-objects/working-copy-store.vo';
import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';
import { describe, expect, it } from 'vitest';

describe('WorkingCopyStore', () => {
  it('keeps the name of a store and of its base snapshot', () => {
    const store = WorkingCopyStore.of({
      store: 's3://team-a/working-copies',
      base: 'base-v1',
    });

    expect(store.store.value).toBe('s3://team-a/working-copies');
    expect(store.base?.value).toBe('base-v1');
  });

  it('starts working copies without a base when it names none', () => {
    expect(WorkingCopyStore.of({ store: 'zfs:tank/work' }).base).toBeNull();
  });

  it('refuses a store or a base that is not a name', () => {
    expect(() => WorkingCopyStore.of({ store: 'team a' })).toThrow(
      InvalidIdentifierError,
    );
    expect(() =>
      WorkingCopyStore.of({ store: 's3://team-a', base: 'base/v1' }),
    ).toThrow(InvalidIdentifierError);
  });

  it('is the same store only with the same name and base', () => {
    const store = WorkingCopyStore.of({ store: 's3://team-a', base: 'b' });

    expect(
      sameWorkingCopyStore(
        store,
        WorkingCopyStore.of({ store: 's3://team-a', base: 'b' }),
      ),
    ).toBe(true);
    expect(
      sameWorkingCopyStore(
        store,
        WorkingCopyStore.of({ store: 's3://team-a' }),
      ),
    ).toBe(false);
    expect(sameWorkingCopyStore(store, null)).toBe(false);
    expect(sameWorkingCopyStore(null, null)).toBe(true);
  });

  it('remembers the base a new base of the same store replaces, and forgets it for another store', () => {
    const v1 = WorkingCopyStore.of({ store: 's3://team-a', base: 'base-v1' });
    const v2 = WorkingCopyStore.of({ store: 's3://team-a', base: 'base-v2' });

    expect(v2.succeeding(v1).formerBase?.value).toBe('base-v1');
    expect(v2.succeeding(v2.succeeding(v1)).formerBase?.value).toBe('base-v1');
    expect(
      v1.succeeding(WorkingCopyStore.of({ store: 's3://team-a' })).formerBase,
    ).toBeNull();
    expect(
      v2.succeeding(
        WorkingCopyStore.of({ store: 's3://team-b', base: 'base-v1' }),
      ).formerBase,
    ).toBeNull();
    expect(v2.succeeding(null).formerBase).toBeNull();
  });

  it('is the same store whatever base it replaced', () => {
    const v2 = WorkingCopyStore.of({ store: 's3://team-a', base: 'base-v2' });

    expect(
      sameWorkingCopyStore(
        v2,
        WorkingCopyStore.of({
          store: 's3://team-a',
          base: 'base-v2',
          formerBase: 'base-v1',
        }),
      ),
    ).toBe(true);
  });
});
