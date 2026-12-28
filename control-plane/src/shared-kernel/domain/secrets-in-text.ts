const REDACTED = '[secret]';

export interface CutText {
  // The text goes on where it ends here, so it can end in the start of a secret.
  readonly isCut: boolean;
}

export type Redact = (text: string, how?: CutText) => string;

const NOT_THERE = -1;

// The text ends before the secret does.
const CUT_OFF = -2;

// As many as JSON puts before one character once it is written into JSON three times.
const MOST_BACKSLASHES = 8;

const SHORT_ESCAPES: ReadonlyMap<string, string> = new Map([
  ['\b', 'b'],
  ['\f', 'f'],
  ['\n', 'n'],
  ['\r', 'r'],
  ['\t', 't'],
]);

const hexOf = (value: number, digits: number): string =>
  value.toString(16).padStart(digits, '0');

const percentOf = (char: string): string =>
  [...new TextEncoder().encode(char)]
    .map((byte) => `%${hexOf(byte, 2)}`)
    .join('');

const afterEscape = (text: string, at: number, escape: string): number => {
  const there = text.slice(at, at + escape.length).toLowerCase();

  if (there === escape) {
    return at + escape.length;
  }

  return there.length < escape.length && escape.startsWith(there)
    ? CUT_OFF
    : NOT_THERE;
};

const afterBackslashes = (text: string, at: number): number => {
  let end = at;

  while (end - at < MOST_BACKSLASHES && text[end] === '\\') {
    end += 1;
  }

  return end;
};

// An address writes a character as %2F. Elsewhere a % is only a %.
type Writing = 'address' | 'other';

// Where one character of a secret ends in a text, however JSON or an address spells it.
const afterChar = (
  text: string,
  at: number,
  char: string,
  writing: Writing,
): number => {
  if (at >= text.length) {
    return CUT_OFF;
  }

  const there = text.charAt(at);

  if (there === '%' && writing === 'address') {
    return afterEscape(text, at, percentOf(char));
  }

  if (there === '\\') {
    const end = afterBackslashes(text, at);

    if (char === '\\') {
      return end;
    }

    if (end === text.length) {
      return CUT_OFF;
    }

    return text[end] === (SHORT_ESCAPES.get(char) ?? char)
      ? end + 1
      : afterEscape(text, end, `u${hexOf(char.charCodeAt(0), 4)}`);
  }

  return there === char || (there === '+' && char === ' ') ? at + 1 : NOT_THERE;
};

const afterWritten = (
  text: string,
  start: number,
  secret: string,
  writing: Writing,
): number => {
  let at = start;

  for (let index = 0; index < secret.length && at >= 0; index += 1) {
    at = afterChar(text, at, secret.charAt(index), writing);
  }

  return at;
};

const afterSecret = (text: string, start: number, secret: string): number => {
  const ends = [
    text.startsWith(secret, start) ? start + secret.length : NOT_THERE,
    afterWritten(text, start, secret, 'other'),
    afterWritten(text, start, secret, 'address'),
  ];

  return (
    ends.find((each) => each >= 0) ??
    (ends.includes(CUT_OFF) ? CUT_OFF : NOT_THERE)
  );
};

const startsOf = (secrets: readonly string[]): RegExp => {
  const first = secrets.map((each) => `\\u${hexOf(each.charCodeAt(0), 4)}`);

  return new RegExp(`[${first.join('')}%+\\\\]`, 'g');
};

/** Takes these secrets out of a text, however JSON or an address spells them. */
export const redacting = (given: readonly string[]): Redact => {
  const secrets = [...new Set(given)]
    .filter((each) => each !== '')
    .sort((one, other) => other.length - one.length);

  if (secrets.length === 0) {
    return (text) => text;
  }

  return (text, { isCut } = { isCut: false }) => {
    const starts = startsOf(secrets);
    const kept: string[] = [];
    let from = 0;

    for (
      let start = starts.exec(text);
      start !== null;
      start = starts.exec(text)
    ) {
      const at = start.index;
      const ends = secrets.map((each) => afterSecret(text, at, each));
      const end = ends.find((each) => each >= 0);

      if (end !== undefined) {
        kept.push(text.slice(from, at), REDACTED);
        from = end;
        starts.lastIndex = end;
      } else if (isCut && ends.includes(CUT_OFF)) {
        return [...kept, text.slice(from, at)].join('');
      }
    }

    return [...kept, text.slice(from)].join('');
  };
};

/** The same for each text in a value, the names of its fields included. */
export const redactedIn = (redact: Redact, value: unknown): unknown => {
  if (typeof value === 'string') {
    return redact(value);
  }

  if (Array.isArray(value)) {
    return value.map((each) => redactedIn(redact, each));
  }

  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, each]) => [
        redact(key),
        redactedIn(redact, each),
      ]),
    );
  }

  return value;
};
