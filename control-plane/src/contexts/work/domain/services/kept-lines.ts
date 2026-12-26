import { itemAt } from '@shared-kernel/domain/item-at';

/** Where a part of a pattern can end in a line, from each place it can start. */
type Part = (line: string, from: readonly number[]) => readonly number[];

interface Parsed {
  readonly part: Part;
  /** How many tokens it is written with. */
  readonly end: number;
}

const LONGEST_PATTERN = 300;

const TOKEN =
  /(?:\[0-9\]|\[\[:digit:\]\]|\\d)\+|(?: |\\s|\[\[:space:\]\])[*+]|\.\*|\\[^\w\s<>`']|[^\\.*+?[\]{}]/y;

// Without -E, these are signs only after a backslash.
const signsOf = (pattern: string): string =>
  pattern.replace(/\\([\s\S])|[|()+?{}]/g, (written, after?: string) =>
    after === undefined
      ? `\\${written}`
      : '|()+?{}'.includes(after)
        ? after
        : written,
  );

const tokensOf = (pattern: string): readonly string[] | null => {
  const tokens: string[] = [];
  const token = new RegExp(TOKEN);

  while (token.lastIndex < pattern.length) {
    const found = token.exec(pattern);

    if (!found) {
      return null;
    }

    tokens.push(found[0]);
  }

  return tokens;
};

const distinct = (places: readonly number[]): readonly number[] => [
  ...new Set(places),
];

const text =
  (written: string): Part =>
  (line, from) =>
    from
      .filter((at) => line.startsWith(written, at))
      .map((at) => at + written.length);

const run =
  (holds: (sign: string) => boolean, least: 0 | 1): Part =>
  (line, from) =>
    distinct(
      from.flatMap((at) => {
        const ends = least === 0 ? [at] : [];

        for (let end = at; end < line.length && holds(line[end]); end += 1) {
          ends.push(end + 1);
        }

        return ends;
      }),
    );

const isDigit = (sign: string): boolean => sign >= '0' && sign <= '9';

const isBlank = (sign: string): boolean => sign.trim() === '';

const partOf = (token: string): Part => {
  if (token === '^') {
    return (_, from) => from.filter((at) => at === 0);
  }
  if (token === '$') {
    return (line, from) => from.filter((at) => at === line.length);
  }
  if (token === '.*') {
    return run(() => true, 0);
  }
  if (token === ' *' || token === ' +') {
    return run((sign) => sign === ' ', token === ' *' ? 0 : 1);
  }
  if (token.length > 1 && /^(?:\\s|\[\[:space:\]\])/.test(token)) {
    return run(isBlank, token.endsWith('*') ? 0 : 1);
  }
  if (token.length > 2) {
    return run(isDigit, 1);
  }

  return text(token.slice(-1));
};

const alternativesFrom = (
  tokens: readonly string[],
  start: number,
): Parsed | null => {
  let sequence: Part[] = [];
  const alternatives = [sequence];
  let at = start;

  for (; at < tokens.length && tokens[at] !== ')'; at += 1) {
    const token = tokens[at];

    if (token === '|') {
      sequence = [];
      alternatives.push(sequence);
      continue;
    }

    const group = token === '(' ? alternativesFrom(tokens, at + 1) : null;

    if (token === '(' && (!group || itemAt(tokens, group.end) !== ')')) {
      return null;
    }

    sequence.push(group ? group.part : partOf(token));
    at = group ? group.end : at;
  }

  return {
    end: at,
    part: (line, from) =>
      distinct(
        alternatives.flatMap((parts) =>
          parts.reduce((places, part) => part(line, places), from),
        ),
      ),
  };
};

/**
 * Whether a line is one that a `grep` with this pattern prints, for the patterns that pick lines of a test run: words
 * and groups of them joined by `|`, `^` and `$`, runs of digits or blanks, and `.*`. Null where it is written with more.
 */
export const keptBy = (
  written: string,
  {
    extended,
    ignoringCase,
  }: { readonly extended: boolean; readonly ignoringCase: boolean },
): ((line: string) => boolean) | null => {
  if (written.length > LONGEST_PATTERN) {
    return null;
  }

  const tokens = tokensOf(extended ? written : signsOf(written));
  const parsed =
    tokens &&
    alternativesFrom(
      ignoringCase
        ? tokens.map((each) =>
            /^\\d|^\\s|^\[/.test(each) ? each : each.toLowerCase(),
          )
        : tokens,
      0,
    );

  if (!tokens || !parsed || parsed.end < tokens.length) {
    return null;
  }

  return (line) => {
    const read = ignoringCase ? line.toLowerCase() : line;
    const places = Array.from({ length: read.length + 1 }, (_, at) => at);

    return parsed.part(read, places).length > 0;
  };
};
