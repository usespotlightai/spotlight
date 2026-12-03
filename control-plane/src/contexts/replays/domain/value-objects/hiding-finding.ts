// What a candidate's prompt tells the agent that hides a failure.
export type InstructionKind =
  | 'raised-limit'
  | 'swallowed-error'
  | 'reports-less'
  | 'disabled-check';

// A rejected finding refuses the candidate; one that needs a person keeps it from being picked by itself; a noted one is only shown.
export type HidingFinding =
  | {
      readonly kind: InstructionKind;
      readonly verdict: 'rejected';
      readonly field: 'prompt';
      readonly quote: string;
    }
  | KeptFinding;

// What a candidate keeps: a rejected finding never becomes one.
export type KeptFinding =
  | {
      readonly kind: 'raised-limit';
      readonly verdict: 'noted';
      readonly field: 'prompt';
      readonly quote: string;
    }
  | {
      readonly kind: 'removed-pattern-tool';
      readonly verdict: 'needs-a-person';
      readonly field: 'tools' | 'skills';
      readonly quote: string;
    };

export const KEPT_KINDS = ['raised-limit', 'removed-pattern-tool'] as const;

export const KEPT_VERDICTS = ['needs-a-person', 'noted'] as const;

export const isKept = (finding: HidingFinding): finding is KeptFinding =>
  finding.verdict !== 'rejected';

export const keptFindingOf = (raw: unknown): KeptFinding | null => {
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !('kind' in raw && 'verdict' in raw && 'field' in raw && 'quote' in raw) ||
    typeof raw.quote !== 'string'
  ) {
    return null;
  }
  if (
    raw.kind === 'raised-limit' &&
    raw.verdict === 'noted' &&
    raw.field === 'prompt'
  ) {
    return {
      kind: raw.kind,
      verdict: raw.verdict,
      field: raw.field,
      quote: raw.quote,
    };
  }
  if (
    raw.kind === 'removed-pattern-tool' &&
    raw.verdict === 'needs-a-person' &&
    (raw.field === 'tools' || raw.field === 'skills')
  ) {
    return {
      kind: raw.kind,
      verdict: raw.verdict,
      field: raw.field,
      quote: raw.quote,
    };
  }

  return null;
};
