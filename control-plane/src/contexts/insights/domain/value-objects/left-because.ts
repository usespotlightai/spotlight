// Why an agent no longer had a question that it had first, as Work says it.
export const LEFT_BECAUSE = [
  'passed-on',
  'too-late',
  'run-failed',
  'said-nothing',
  'paused',
  'at-ceiling',
  'agent-gone',
  'stopped',
  'needs-a-person',
  'may-not-answer',
] as const;

export type LeftBecause = (typeof LEFT_BECAUSE)[number];

// Null when nobody said why, and for a reason that only a newer server knows.
export const leftBecauseOf = (
  said: string | null | undefined,
): LeftBecause | null => LEFT_BECAUSE.find((each) => each === said) ?? null;
