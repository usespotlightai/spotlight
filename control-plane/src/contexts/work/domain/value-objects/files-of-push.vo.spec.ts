import { FilesOfPush } from '@work/domain/value-objects/files-of-push.vo';
import { describe, expect, it } from 'vitest';

describe('FilesOfPush', () => {
  it.each([
    [{ adds: true, complete: true }, true],
    [{ adds: false, complete: true }, false],
    [{ adds: true, complete: false }, true],
    [{ adds: false, complete: false }, true],
  ])('tells the hooks of a push that is %o: %s', (listed, asks) => {
    expect(FilesOfPush.listed({ files: ['a.ts'], ...listed }).asksHooks).toBe(
      asks,
    );
  });

  it('tells the hooks of a push whose files nobody listed', () => {
    expect(FilesOfPush.UNKNOWN).toMatchObject({ files: [], complete: false });
    expect(FilesOfPush.UNKNOWN.asksHooks).toBe(true);
  });
});
