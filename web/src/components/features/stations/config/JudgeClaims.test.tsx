import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { JudgeClaims } from '@/components/features/stations/config/JudgeClaims';

const claimsOf = (count: number) =>
  Array.from({ length: count }, (_, at) => `Claim ${at + 1}`);

describe('JudgeClaims', () => {
  it.each([
    [9, '1'],
    [10, '2'],
    [100, '3'],
  ])('sizes the gutter of %i claims for %s marker digits', (count, digits) => {
    render(<JudgeClaims claims={claimsOf(count)} />);

    expect(
      screen.getByRole('list').style.getPropertyValue('--marker-digits'),
    ).toBe(digits);
  });
});
