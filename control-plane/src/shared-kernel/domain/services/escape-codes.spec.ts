import { withoutEscapeCodes } from '@shared-kernel/domain/services/escape-codes';
import { describe, expect, it } from 'vitest';

const ESC = String.fromCharCode(27);
const BELL = String.fromCharCode(7);

describe('withoutEscapeCodes', () => {
  it.each([
    ['a colour', `${ESC}[31mred${ESC}[0m`, 'red'],
    ['a character set', `${ESC}(Btext`, 'text'],
    ['a saved cursor', `${ESC}7text${ESC}8`, 'text'],
    ['a title', `${ESC}]0;a title${BELL}text`, 'text'],
    [
      'a link, but not its text',
      `see ${ESC}]8;;https://ci.example.com/1${ESC}\\the report${ESC}]8;;${ESC}\\.`,
      'see the report.',
    ],
  ])('removes %s', (_code, text, shown) => {
    expect(withoutEscapeCodes(text)).toBe(shown);
  });

  it('keeps the address and the text of a link that does not end on its line', () => {
    expect(
      withoutEscapeCodes(`${ESC}]8;;https://ci.example.com/1 cut\nnext`),
    ).toBe('8;;https://ci.example.com/1 cut\nnext');
  });
});
