const REPLACEMENT = '\uFFFD';

const NUL = '\0';

// What Postgres refuses, as JSON.stringify escapes it. It writes a whole emoji as it is, so an escaped surrogate is always half of one.
const REFUSED = /\\u(?:0000|d[89a-f][0-9a-f]{2})/g;

// A code behind an odd number of backslashes is a written one, such as `\\\\u0000`: the last of them escapes the backslash of the code.
export const isWritten = (json: string, at: number): boolean => {
  let before = at;

  while (json[before - 1] === '\\') {
    before -= 1;
  }

  return (at - before) % 2 === 1;
};

/** A text with each NUL replaced by U+FFFD, as Postgres stores none. Half an emoji needs nothing here: it becomes U+FFFD once the text is encoded. */
export const storableText = (text: string): string =>
  text.includes(NUL) ? text.replaceAll(NUL, REPLACEMENT) : text;

/** The JSON of a value, with each NUL and each half of an emoji replaced by U+FFFD, as Postgres refuses a jsonb with either. */
export const storableJson = (value: unknown): string => {
  const json = JSON.stringify(value);

  return json.replace(REFUSED, (code, at: number) =>
    isWritten(json, at) ? code : REPLACEMENT,
  );
};
