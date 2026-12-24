import type { RunFailureCode } from '@shared-kernel/domain/value-objects/run-failure-code';

export const RUN_ENDINGS = [
  'completed',
  'failed',
  'stopped',
  'exhausted',
  'cancelled',
  'superseded',
] as const;

export type RunEnding = (typeof RUN_ENDINGS)[number];

export const TIMED_OUT: RunFailureCode = 'timed-out';

// The endings with which a run that timed out counts as timed out: failed, exhausted if that was its last try, or cancelled while it waited to retry. One that a later run superseded does not count.
export const TIMED_OUT_ENDINGS: readonly RunEnding[] = [
  'failed',
  'exhausted',
  'cancelled',
];

const WORK_ENDINGS: readonly RunEnding[] = ['completed', 'stopped'];

export const leftWork = (ending: RunEnding): boolean =>
  WORK_ENDINGS.includes(ending);
