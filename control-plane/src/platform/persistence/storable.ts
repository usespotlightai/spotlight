const REPLACEMENT = '\uFFFD';

const NUL = '\0';

// One escape of a JSON text: a character code, or a single character such as `\\`, so that a written `\\u0000` stays as it is.
const ESCAPE = /\\(?:u[0-9a-f]{4}|.)/g;

// JSON.stringify writes a whole emoji as it is, so an escaped surrogate is always half of one.
const REFUSED_ESCAPE = /^\\u(?:0000|d[89a-f][0-9a-f]{2})$/;

/** A text with each NUL replaced by U+FFFD, as Postgres stores none. Half an emoji needs nothing here: it becomes U+FFFD once the text is encoded. */
export const storableText = (text: string): string =>
  text.includes(NUL) ? text.replaceAll(NUL, REPLACEMENT) : text;

/** The JSON of a value, with each NUL and each half of an emoji replaced by U+FFFD, as Postgres refuses a jsonb with either. */
export const storableJson = (value: unknown): string => {
  const json = JSON.stringify(value);

  return json.includes('\\u')
    ? json.replace(ESCAPE, (escape) =>
        REFUSED_ESCAPE.test(escape) ? REPLACEMENT : escape,
      )
    : json;
};
