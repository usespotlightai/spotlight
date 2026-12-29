import { soleHolderIn } from '@change-review/domain/services/block-search';
import { describe, expect, it } from 'vitest';

const NOWHERE = { text: '' };

describe('soleHolderIn', () => {
  const block = 'constanswer=42;returnanswer+other;';

  it('finds a block at any place of a text', () => {
    for (let before = 0; before < 40; before += 1) {
      const holder = { text: `${'x'.repeat(before)}${block}yy` };

      expect(soleHolderIn([{ text: 'zz' }, holder])(block, NOWHERE)).toBe(
        holder,
      );
    }
  });

  it('finds a block of every length', () => {
    for (let length = 1; length <= block.length; length += 1) {
      const holder = { text: `xyz${block}` };

      expect(soleHolderIn([holder])(block.slice(-length), NOWHERE)).toBe(
        holder,
      );
    }
  });

  it('finds nothing where two texts hold the block', () => {
    const holders = [{ text: block }, { text: `x${block}` }];

    expect(soleHolderIn(holders)(block, NOWHERE)).toBeNull();
  });

  it('leaves out the place that the block comes from', () => {
    const own = { text: block };
    const other = { text: `x${block}` };

    expect(soleHolderIn([own, other])(block, own)).toBe(other);
    expect(soleHolderIn([own])(block, own)).toBeNull();
  });
});
