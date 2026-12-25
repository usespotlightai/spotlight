const CUT_MARK = ' …';

const LOOSE_END = /[\s,;:.]/u;

const isHighSurrogate = (unit: number): boolean =>
  unit >= 0xd800 && unit <= 0xdbff;

/** The start of a text, at most `most` characters long. A character of two units, such as an emoji, is kept whole or left out: Postgres takes no half of one. */
export const startOf = (text: string, most: number): string => {
  const end = Math.max(0, most);

  return text.length > end && isHighSurrogate(text.charCodeAt(end - 1))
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
