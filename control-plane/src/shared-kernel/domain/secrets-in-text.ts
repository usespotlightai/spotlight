const REDACTED = '[secret]';

interface CutText {
  // The text goes on where it ends here, so it can end in the start of a secret.
  readonly isCut: boolean;
}

export type Redact = (text: string, how?: CutText) => string;

// A text as it reads once some escapes in it are undone.
interface Reading {
  readonly units: Uint16Array;
  // Where each unit starts in the text, and where the last one ends.
  readonly starts: Int32Array;
}

interface Span {
  readonly start: number;
  readonly end: number;
}

interface Needle {
  readonly units: Uint16Array;
  // For each start of the secret, how much of its end is a start of the secret again.
  readonly borders: Int32Array;
}

type Escapes = 'json' | 'address' | 'both';

// Undoing both at once can undo what belongs to a secret, such as a percent sign in it.
const WAYS: readonly Escapes[] = ['both', 'json', 'address'];

// How often an escape can be written with escapes, as in JSON inside JSON inside an address.
const MOST_NESTED = 5;

// What an escape inside an escape is written with.
const WRITES_ESCAPES = '%\\"/u0123456789abcdefABCDEFnrt';

const NO_ESCAPE = -1;

const NOWHERE = -1;

const codeOf = (char: string): number => char.charCodeAt(0);

const BACKSLASH = codeOf('\\');
const PERCENT = codeOf('%');
const LETTER_U = codeOf('u');

const SHORT_ESCAPES: ReadonlyMap<number, number> = new Map(
  [
    ['"', '"'],
    ['\\', '\\'],
    ['/', '/'],
    ['b', '\b'],
    ['f', '\f'],
    ['n', '\n'],
    ['r', '\r'],
    ['t', '\t'],
  ].map(([written = '', char = '']) => [codeOf(written), codeOf(char)]),
);

const unitsOf = (text: string): Uint16Array => {
  const units = new Uint16Array(text.length);

  for (let at = 0; at < text.length; at += 1) {
    units[at] = text.charCodeAt(at);
  }

  return units;
};

const digitOf = (unit: number): number => {
  if (unit >= 0x30 && unit <= 0x39) {
    return unit - 0x30;
  }

  const lower = unit | 0x20;

  return lower >= 0x61 && lower <= 0x66 ? lower - 0x57 : NO_ESCAPE;
};

const hexAt = (units: Uint16Array, from: number, digits: number): number => {
  if (from + digits > units.length) {
    return NO_ESCAPE;
  }

  let value = 0;

  for (let at = from; at < from + digits; at += 1) {
    const digit = digitOf(units[at]);

    if (digit === NO_ESCAPE) {
      return NO_ESCAPE;
    }

    value = value * 16 + digit;
  }

  return value;
};

const isUnicodeAt = (units: Uint16Array, at: number): boolean =>
  units[at] === BACKSLASH && units[at + 1] === LETTER_U;

const escapedAt = (
  units: Uint16Array,
  at: number,
  escapes: Escapes,
): number => {
  if (units[at] === PERCENT) {
    if (escapes === 'json') {
      return NO_ESCAPE;
    }

    // One byte. A secret is looked for in its bytes too.
    return hexAt(units, at + 1, 2);
  }

  if (units[at] !== BACKSLASH || escapes === 'address') {
    return NO_ESCAPE;
  }

  return isUnicodeAt(units, at)
    ? hexAt(units, at + 2, 4)
    : (SHORT_ESCAPES.get(units[at + 1]) ?? NO_ESCAPE);
};

const widthAt = (units: Uint16Array, at: number): number => {
  if (units[at] === PERCENT) {
    return 3;
  }

  return isUnicodeAt(units, at) ? 6 : 2;
};

const asWritten = (text: string): Reading => {
  const starts = new Int32Array(text.length + 1);

  for (let at = 0; at <= text.length; at += 1) {
    starts[at] = at;
  }

  return { units: unitsOf(text), starts };
};

// Undoes each escape once. Null where there is none.
// One that stands for nothing sought stays, as it may be none: the start of a secret behind a percent sign.
const unescaped = (
  { units, starts }: Reading,
  escapes: Escapes,
  sought: ReadonlySet<number>,
): Reading | null => {
  const read = new Uint16Array(units.length);
  const from = new Int32Array(units.length + 1);
  let size = 0;

  for (let at = 0; at < units.length; size += 1) {
    const undone = escapedAt(units, at, escapes);
    const escaped = sought.has(undone) ? undone : NO_ESCAPE;

    from[size] = starts[at];
    read[size] = escaped === NO_ESCAPE ? units[at] : escaped;
    at += escaped === NO_ESCAPE ? 1 : widthAt(units, at);
  }

  if (size === units.length) {
    return null;
  }

  from[size] = starts[units.length];

  return { units: read.subarray(0, size), starts: from.subarray(0, size + 1) };
};

const readingsOf = function* (
  text: string,
  sought: ReadonlySet<number>,
): Generator<Reading> {
  const written = asWritten(text);

  yield written;

  for (const escapes of WAYS) {
    let reading = unescaped(written, escapes, sought);

    for (let nested = 1; reading !== null; nested += 1) {
      yield reading;
      reading =
        nested < MOST_NESTED ? unescaped(reading, escapes, sought) : null;
    }
  }
};

const needleOf = (secret: string): Needle => {
  const units = unitsOf(secret);
  const borders = new Int32Array(units.length);

  for (let at = 1, same = 0; at < units.length; at += 1) {
    while (same > 0 && units[at] !== units[same]) {
      same = borders[same - 1];
    }

    same += units[at] === units[same] ? 1 : 0;
    borders[at] = same;
  }

  return { units, borders };
};

// Where an escape starts that the end of the text breaks off.
const brokenEscapeIn = (units: Uint16Array): number => {
  for (let at = Math.max(units.length - 5, 0); at < units.length; at += 1) {
    const end = String.fromCharCode(...units.subarray(at));

    if (/^(\\(u[0-9a-f]{0,3})?|%[0-9a-f]?)$/i.test(end)) {
      return at;
    }
  }

  return units.length;
};

/**
 * Finds a secret in time that grows with the text alone, however often its letters repeat (Knuth, Morris and Pratt).
 * Tells where the start of one begins that the end of the text breaks off.
 */
const found = (
  { units, starts }: Reading,
  { units: secret, borders }: Needle,
  spans: Span[],
  broken: number,
): number => {
  let cut = starts[units.length];
  let last: Span | null = null;
  let same = 0;

  for (let at = 0; at < units.length; at += 1) {
    if (at === broken) {
      cut = starts[at - same];
    }

    while (same > 0 && units[at] !== secret[same]) {
      same = borders[same - 1];
    }

    same += units[at] === secret[same] ? 1 : 0;

    if (same === secret.length) {
      const start = starts[at + 1 - same];
      const end = starts[at + 1];

      if (last !== null && start < last.end) {
        last = { start: last.start, end };
      } else {
        if (last !== null) {
          spans.push(last);
        }

        last = { start, end };
      }

      same = borders[same - 1];
    }
  }

  if (last !== null) {
    spans.push(last);
  }

  return Math.min(cut, starts[units.length - same]);
};

// How far each place is inside an escape of JSON, which nobody can cut apart and still read the rest.
const insideEscapes = (text: string): Uint8Array => {
  const units = unitsOf(text);
  const inside = new Uint8Array(units.length + 1);

  for (let at = 0; at < units.length;) {
    const isEscape = escapedAt(units, at, 'json') !== NO_ESCAPE;
    const width = isEscape ? widthAt(units, at) : 1;

    for (let step = 1; step < width; step += 1) {
      inside[at + step] = step;
    }

    at += width;
  }

  return inside;
};

const withoutSpans = (
  text: string,
  spans: readonly Span[],
  cut: number,
): string => {
  if (spans.length === 0) {
    return text.slice(0, cut);
  }

  const inside = insideEscapes(text);
  const kept: string[] = [];
  let from = 0;

  for (const { start, end } of [...spans].sort(
    (one, other) => one.start - other.start || other.end - one.end,
  )) {
    if (start >= from && start < cut) {
      kept.push(text.slice(from, start - inside[start]), REDACTED);
    }

    if (start < cut) {
      from = Math.max(from, end);

      while (inside[from] > 0) {
        from += 1;
      }
    }
  }

  return [...kept, text.slice(from, Math.max(from, cut))].join('');
};

// As it is written, as its bytes, and as a form writes its spaces.
const writingsOf = (secret: string): readonly string[] => [
  secret,
  Array.from(new TextEncoder().encode(secret), (byte) =>
    String.fromCharCode(byte),
  ).join(''),
  secret.replaceAll(' ', '+'),
];

/** Takes these secrets out of a text, however JSON or an address spells them, also one inside the other. */
export const redacting = (secrets: readonly string[]): Redact => {
  const writings = [...new Set(secrets.flatMap(writingsOf))].filter(
    (each) => each !== '',
  );

  if (writings.length === 0) {
    return (text) => text;
  }

  const needles = writings.map(needleOf);
  const sought = new Set([
    ...needles.flatMap(({ units }) => [...units]),
    ...unitsOf(WRITES_ESCAPES),
  ]);

  return (text, { isCut } = { isCut: false }) => {
    const spans: Span[] = [];
    let cut = text.length;

    for (const reading of readingsOf(text, sought)) {
      const broken = isCut ? brokenEscapeIn(reading.units) : NOWHERE;

      for (const needle of needles) {
        cut = Math.min(cut, found(reading, needle, spans, broken));
      }
    }

    return withoutSpans(text, spans, isCut ? cut : text.length);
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
