const oneOrMore = (part: string): string => `(${part})+`;

/** A line of nothing but words. */
export const LINE_OF_WORDS = `^${oneOrMore('[a-z]+')}$`;

/** Ends with a full stop. */
export const LONG_LINE = `${'word'.repeat(8)}.`;

/** Any number of lines, as an expression writes it. */
export const ANY_LINES = `${['(', ['.', String.raw`\\n`].join('|'), ')'].join('')}*`;
