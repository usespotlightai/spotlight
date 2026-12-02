const CUT_MARK = ' …';

/** Cuts a text to at most `most` characters, marked with an ellipsis; the punctuation the cut leaves at the end goes, so the mark never follows a comma. */
export const cut = (text: string, most: number): string => {
  if (text.length <= most) {
    return text;
  }

  const kept = text.slice(0, most - CUT_MARK.length);
  const ended = kept.replace(/[\s,;:.]+$/u, '');

  return `${ended.length > 0 ? ended : kept}${CUT_MARK}`;
};

/** Ends a sentence with a full stop, unless it ends in one already or in the mark of a cut text. */
export const sentence = (text: string): string =>
  /[.!?…]$/u.test(text) ? text : `${text}.`;

/** A count with its noun in the singular or the plural, as in "1 task" or "3 tasks". */
export const counted = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

export const listed = (items: readonly string[]): string =>
  items.length <= 1
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

export const medianOf = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : Math.round(((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2);
};
