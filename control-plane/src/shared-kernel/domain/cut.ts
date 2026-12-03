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
