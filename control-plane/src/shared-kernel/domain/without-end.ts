// Each walks back from the end once, where a pattern anchored at the end would start again at every match before it.

/** The text up to the last character that is not one of these; `dropped` matches a single character. */
export const withoutTrailing = (text: string, dropped: RegExp): string => {
  let end = text.length;

  while (end > 0 && dropped.test(text.charAt(end - 1))) {
    end -= 1;
  }

  return text.slice(0, end);
};

/** The text without this ending, however often it stands there. */
export const withoutEnding = (text: string, ending: string): string => {
  let end = text.length;

  while (ending !== '' && text.endsWith(ending, end)) {
    end -= ending.length;
  }

  return text.slice(0, end);
};
