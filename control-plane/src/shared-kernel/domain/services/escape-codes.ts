const ESCAPE = String.fromCharCode(27);

const BELL = String.fromCharCode(7);

// Escape codes as terminals read them: a string, a control sequence, or a short code. A string, such as the address of a link, ends in a bell or in an escape and a backslash. One that does not end on its line loses only its first two characters: its address stays, and so does the text after it.
const ESCAPE_CODES = new RegExp(
  [
    `${ESCAPE}[\\]PX^_][^${BELL}${ESCAPE}\\r\\n]*(?:${BELL}|${ESCAPE}\\\\)`,
    `${ESCAPE}\\[[0-?]*[ -/]*[@-~]?`,
    `${ESCAPE}[ -/]*[0-~]?`,
  ].join('|'),
  'g',
);

export const withoutEscapeCodes = (text: string): string =>
  text.replace(ESCAPE_CODES, '');
