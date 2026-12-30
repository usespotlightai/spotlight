import {
  isRunFailureCode,
  type RunFailureCode,
} from '@shared-kernel/domain/value-objects/run-failure-code';

const CAN_PASS: Record<RunFailureCode, boolean> = {
  exited: true,
  'runner-lost': true,
  'timed-out': true,
  unfetched: true,
  unprovisioned: true,
  'start-gate-unanswered': true,
  'usage-limited': false,
  'credential-rejected': false,
  'secrets-not-allowed': false,
  unprepared: false,
  refused: false,
  cancelled: false,
  superseded: false,
};

/** Whether another run can go better. The others fail again until a person changes something, or were ended on purpose. */
export const canPass = (failure: string | null): boolean =>
  failure !== null && isRunFailureCode(failure) && CAN_PASS[failure];
