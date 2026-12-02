// The tags an agent harness wraps a tool's output in, such as
// <tool_use_error>…</tool_use_error>. They are the harness's markup, not the
// tool's words, so text shown to people leaves them out. Only these names
// are dropped: other markup in a tool's output, like Array<string> or
// <stdin>, is part of what it said.
export const HARNESS_TAG_NAMES = ['tool_use_error'] as const;

const HARNESS_TAG = new RegExp(
  `</?(?:${HARNESS_TAG_NAMES.join('|')})(?:\\s[^<>]*)?>`,
  'g',
);

export const withoutHarnessTags = (text: string): string =>
  text.replace(HARNESS_TAG, '').trim();
