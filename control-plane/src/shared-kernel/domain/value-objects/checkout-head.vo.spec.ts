import { InvalidCheckoutHeadError } from '@shared-kernel/domain/exceptions/invalid-checkout-head.error';
import { CheckoutHead } from '@shared-kernel/domain/value-objects/checkout-head.vo';
import { describe, expect, it } from 'vitest';

const COMMIT = 'a'.repeat(40);
const BASE = 'b'.repeat(40);

describe('CheckoutHead', () => {
  it('keeps the commit its base branch was at, so a replay serves the base there (R11-P3-12)', () => {
    const head = CheckoutHead.of({ path: 'api', commit: COMMIT, base: BASE });

    expect(head.base).toBe(BASE);
    expect(head.parts).toEqual({ path: 'api', commit: COMMIT, base: BASE });
    expect(CheckoutHead.of(head.parts).base).toBe(BASE);
  });

  it('keeps no base where none was told, as end heads and older starts have none', () => {
    const head = CheckoutHead.of({ path: 'api', commit: COMMIT });

    expect(head.base).toBeNull();
    expect(head.parts).toEqual({ path: 'api', commit: COMMIT });
  });

  it('refuses a base not named by its full SHA', () => {
    expect(() =>
      CheckoutHead.of({ path: 'api', commit: COMMIT, base: 'main' }),
    ).toThrow(InvalidCheckoutHeadError);
  });

  it('is the same checkout at the same commit, whatever base a later attempt read', () => {
    expect(
      CheckoutHead.of({ path: 'api', commit: COMMIT, base: BASE }).equals(
        CheckoutHead.of({ path: 'api', commit: COMMIT, base: 'c'.repeat(40) }),
      ),
    ).toBe(true);
  });
});
