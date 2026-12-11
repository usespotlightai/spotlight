// Why a harness is held in a workspace: its model account met a usage limit (R11-P3-4), or its provider rejected the runner's credential (R11-P3-14).
const HOLD_CAUSES = ['usage-limit', 'rejected-credential'] as const;

export type HoldCause = (typeof HOLD_CAUSES)[number];

export const isHoldCause = (raw: string): raw is HoldCause =>
  (HOLD_CAUSES as readonly string[]).includes(raw);
