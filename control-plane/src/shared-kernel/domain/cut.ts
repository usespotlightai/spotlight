/// <reference lib="es2022.intl" />
const CUT_MARK = ' …';

const LOOSE_END = /[\s,;:.]/u;

const isHighSurrogate = (unit: number): boolean =>
  unit >= 0xd800 && unit <= 0xdbff;

// A real character is shorter; without a bound, a text of nothing but joined marks would lose almost all of itself.
const LONGEST_CHARACTER = 64;

const GRAPHEMES = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** The start of a text, at most `most` characters long. What a person reads as one character, such as a family emoji or a letter with its accent, is kept whole or left out. One that does not fit on its own, or that would cost more than 64 units, is broken, but never within a surrogate pair: Postgres takes no half of one. */
export const startOf = (text: string, most: number): string => {
  const end = Math.max(0, most);

  if (text.length <= end) {
    return text;
  }

  // Whether a character goes on over the border shows in what stands before it and the next one, of at most two units.
  const last = GRAPHEMES.segment(text.slice(0, end + 2)).containing(end);

  if (last && last.index > 0 && end - last.index <= LONGEST_CHARACTER) {
    return text.slice(0, last.index);
  }

  return isHighSurrogate(text.charCodeAt(end - 1))
    ? text.slice(0, end - 1)
    : text.slice(0, end);
};

const withoutLooseEnd = (text: string): string => {
  let end = text.length;

  while (end > 0 && LOOSE_END.test(text.charAt(end - 1))) {
    end -= 1;
  }

  return text.slice(0, end);
};

/** Cuts a text to at most `most` characters, marked with an ellipsis; the punctuation the cut leaves at the end goes, so the mark never follows a comma. */
export const cut = (text: string, most: number): string => {
  if (text.length <= most) {
    return text;
  }

  const kept = startOf(text, most - CUT_MARK.length);
  const ended = withoutLooseEnd(kept);

  return `${ended.length > 0 ? ended : kept}${CUT_MARK}`;
};
