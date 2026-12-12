const FENCE_AT_LEAST = 3;

/**
 * Text an agent wrote, as a fenced block GitHub shows as it is: no @mention in it notifies anyone, and no "Fixes #1"
 * in it closes an issue on merge. The fence is longer than any run of backticks in the text, so the text cannot end it.
 */
export const inertBlock = (text: string, indent = ''): string => {
  const longest = Math.max(
    0,
    ...[...text.matchAll(/`+/g)].map((each) => each[0].length),
  );
  const fence = '`'.repeat(Math.max(FENCE_AT_LEAST, longest + 1));

  return [fence, ...text.split('\n'), fence]
    .map((line) => `${indent}${line}`)
    .join('\n');
};
