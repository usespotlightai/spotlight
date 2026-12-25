import { withoutHidden } from '@shared-kernel/domain/services/shown-text';
import { describe, expect, it } from 'vitest';

describe('the text its readers see', () => {
  it.each([
    ['one <!-- two --> three', 'one  three'],
    ['<!-- one -->two<!---->', 'two'],
    ['one <!-- two', 'one <!-- two'],
    ['one --> two', 'one --> two'],
    ['', ''],
  ])('is read from %j', (text, shown) => {
    expect(withoutHidden(text)).toBe(shown);
  });
});
