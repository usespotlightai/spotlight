import { isWritten } from '@platform/persistence/storable';

const QUOTE = '"';

const isDigit = (char: string | undefined): boolean =>
  char !== undefined && char >= '0' && char <= '9';

// Behind the text that starts at this quote.
const behindText = (json: string, start: number): number => {
  let end = json.indexOf(QUOTE, start + 1);

  while (isWritten(json, end)) {
    end = json.indexOf(QUOTE, end + 1);
  }

  return end + 1;
};

// `1.5e+300` becomes 301 digits, and `1.5e-7` becomes `0.00000015`.
const growthOfNumber = (json: string, e: number): number => {
  let first = e;
  let end = e + 2;

  while (isDigit(json[first - 1]) || json[first - 1] === '.') {
    first -= 1;
  }

  while (isDigit(json[end])) {
    end += 1;
  }

  const exponent = Number(json.slice(e + 2, end));
  const decimals = Math.max(e - first - 2, 0);
  const written = json[e + 1] === '-' ? 2 + exponent + decimals : 1 + exponent;

  return written - (end - first);
};

/**
 * How many bytes Postgres sends when it writes a jsonb as text, for the JSON that JSON.stringify makes of a value. It
 * puts a space behind each comma and colon, and writes each number out in full: `1e308` takes 309 digits.
 */
export const jsonbTextBytes = (json: string): number => {
  let grown = 0;
  let at = 0;

  while (at < json.length) {
    const char = json[at];

    if (char === QUOTE) {
      at = behindText(json, at);
      continue;
    }

    if (char === ',' || char === ':') {
      grown += 1;
    } else if (char === 'e' && (json[at + 1] === '+' || json[at + 1] === '-')) {
      grown += growthOfNumber(json, at);
    }

    at += 1;
  }

  return Buffer.byteLength(json) + grown;
};
