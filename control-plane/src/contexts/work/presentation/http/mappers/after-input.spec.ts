import { BadRequestException } from '@nestjs/common';
import { afterInput } from '@work/presentation/http/mappers/after-input';
import { describe, expect, it } from 'vitest';

describe('afterInput', () => {
  it('takes the position of a note, -1 for none, and no position at all', () => {
    expect(afterInput(4)).toBe(4);
    expect(afterInput(-1)).toBe(-1);
    expect(afterInput(undefined)).toBeNull();
  });

  it.each([null, '4', 1.5, -2, Number.NaN])('refuses %j', (value) => {
    expect(() => afterInput(value)).toThrow(BadRequestException);
  });
});
