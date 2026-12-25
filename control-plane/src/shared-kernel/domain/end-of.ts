const isLowSurrogate = (unit: number): boolean =>
  unit >= 0xdc00 && unit <= 0xdfff;

/** The end of a text, at most `most` characters long. A character of two units, such as an emoji, is kept whole or left out. */
export const endOf = (text: string, most: number): string => {
  const start = Math.max(0, text.length - Math.max(0, most));

  return start > 0 && isLowSurrogate(text.charCodeAt(start))
    ? text.slice(start + 1)
    : text.slice(start);
};
