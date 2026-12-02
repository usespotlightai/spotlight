export const DAY_FORMAT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

const WRAPPER =
  /^<tool_use_error(?:\s[^<>]*)?>([\s\S]*?)(?:<\/tool_use_error>)?$/;

// A tool's text without the <tool_use_error> tag the harness wraps it in.
// Other markup, even at the start, is what the tool said.
export const unwrapped = (text: string): string => {
  const trimmed = text.trim();

  return WRAPPER.exec(trimmed)?.[1].trim() ?? trimmed;
};

export const cut = (text: string, most: number): string =>
  text.length > most ? `${text.slice(0, most - 2)} …` : text;

/** A count with its noun in the singular or the plural, as in "1 task" or "3 tasks". */
export const counted = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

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
