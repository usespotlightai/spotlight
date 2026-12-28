import { describe, expect, it } from 'vitest';

import type { ChangeStack } from '@/lib/change-stack';
import { followedLayer } from '@/lib/followed-layer';
import {
  CHECKOUT,
  CHECKOUT_REDRAFTED,
  CHECKOUT_REPLACED,
} from '@/test/fixtures/change-stack-cases';

const editedIn = (stack: ChangeStack, path: string): ChangeStack => ({
  ...stack,
  files: stack.files.map((file) =>
    file.path === path
      ? {
          ...file,
          hunks: file.hunks.map((hunk) => ({
            ...hunk,
            patch: `${hunk.patch}\n+export const more = true;`,
          })),
        }
      : file,
  ),
});

const without = (stack: ChangeStack, title: string): ChangeStack => ({
  ...stack,
  files: stack.files.filter((file) => !file.path.includes('refund')),
  cohorts: stack.cohorts.map((cohort) => ({
    ...cohort,
    layers: cohort.layers.filter((layer) => layer.title !== title),
  })),
});

describe('followedLayer', () => {
  it('finds the same changes in a newer stack, where every layer has moved', () => {
    expect(followedLayer(CHECKOUT, 'c1.l4', CHECKOUT_REPLACED)).toBe('c1.l5');
  });

  it('finds the same hunks after a redraft of the same stack', () => {
    expect(followedLayer(CHECKOUT, 'c1.l4', CHECKOUT_REDRAFTED)).toBe('c1.l3');
  });

  it('follows the files where their lines changed too', () => {
    expect(
      followedLayer(
        CHECKOUT,
        'c1.l4',
        editedIn(CHECKOUT_REPLACED, 'src/checkout/refund.ts'),
      ),
    ).toBe('c1.l5');
  });

  it('follows the first layer when the address names none', () => {
    expect(followedLayer(CHECKOUT, null, CHECKOUT_REPLACED)).toBe('c1.l2');
  });

  it('leaves the address alone when the layer has not moved', () => {
    expect(followedLayer(CHECKOUT, null, { ...CHECKOUT })).toBeNull();
    expect(followedLayer(CHECKOUT, 'c1.l4', { ...CHECKOUT })).toBe('c1.l4');
  });

  it('goes to the start when nothing of the layer is left', () => {
    expect(
      followedLayer(
        CHECKOUT,
        'c1.l4',
        without(CHECKOUT_REPLACED, 'Refund a payment'),
      ),
    ).toBeNull();
  });
});
