export const DAY_FORMAT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

const OPENING_TAG = /^<([A-Za-z][\w-]*)(?:\s[^<>]*)?>/;

// A tool's text without the XML-like tags a harness wraps it in, such as
// <tool_use_error>…</tool_use_error>. Only a tag that opens the text is a
// wrapper, with its closing tag; a tag inside the text, like Array<string>, stays.
export const unwrapped = (text: string): string => {
  let rest = text.trim();

  for (
    let found = OPENING_TAG.exec(rest);
    found;
    found = OPENING_TAG.exec(rest)
  ) {
    const closing = `</${found[1]}>`;
    const inner = rest.slice(found[0].length);
    const end = inner.lastIndexOf(closing);

    rest = (
      end === -1
        ? inner
        : inner.slice(0, end) + inner.slice(end + closing.length)
    ).trim();
  }

  return rest;
};

export const cut = (text: string, most: number): string =>
  text.length > most ? `${text.slice(0, most - 2)} …` : text;

export const listed = (items: readonly string[]): string =>
  items.length <= 1
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

export const medianOf = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : Math.round(((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2);
};
