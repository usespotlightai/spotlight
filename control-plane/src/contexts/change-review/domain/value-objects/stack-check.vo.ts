import { InvalidStackCheckError } from '@change-review/domain/exceptions/invalid-stack-check.error';
import { isOneOf } from '@change-review/domain/services/one-of';
import { waitExpiredSince } from '@change-review/domain/value-objects/runner-assignment.vo';
import type { RunnerLease } from '@change-review/domain/value-objects/runner-claim.vo';
import type {
  HunkId,
  LayerId,
} from '@change-review/domain/value-objects/stack-ids';
import { endOf } from '@shared-kernel/domain/end-of';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const CHECK_STATUS_VIEWS = ['waiting', 'checked', 'skipped'] as const;

export type CheckStatusView = (typeof CHECK_STATUS_VIEWS)[number];

export const STACK_CHECK_STATUSES = [
  'waiting',
  'redrafting',
  'checked',
  'skipped',
] as const;

export type StackCheckStatus = (typeof STACK_CHECK_STATUSES)[number];

export interface CheckStatusInput {
  readonly status: StackCheckStatus;
  readonly waitingSince: Date;
  readonly lease: RunnerLease;
}

const waitExpiredAt = (check: CheckStatusInput, now: Date): boolean =>
  waitExpiredSince(check.waitingSince, check.lease, now);

export const checkStatusAt = (
  check: CheckStatusInput,
  now: Date,
): CheckStatusView => {
  switch (check.status) {
    case 'waiting':
      return waitExpiredAt(check, now) ? 'skipped' : 'waiting';
    case 'redrafting':
      return 'waiting';
    case 'checked':
    case 'skipped':
      return check.status;
  }
};

export const WHOLE_STEP = 'whole';

export type StepId = LayerId | typeof WHOLE_STEP;

export const MAX_CHECK_COMMAND = 65_536;

export interface CheckStep {
  readonly id: StepId;
  /** Whether it starts from the base again, without the hunks of the step before it. */
  readonly startsOver: boolean;
  /** The hunks it adds to those it starts with. */
  readonly hunks: readonly HunkId[];
  readonly stopsOnFailure: boolean;
  readonly runsSetup: boolean;
}

export interface CheckedStep {
  readonly step: StepId;
  readonly passed: boolean;
  readonly output: string;
  readonly durationMs: number;
}

export const REPORTED_SKIPS = [
  'no-base',
  'no-checkout',
  'checkout-failed',
  'setup-failed',
  'working-copy-failed',
  'out-of-time',
  'no-image',
] as const;

type ReportedSkip = (typeof REPORTED_SKIPS)[number];

const QUEUE_TIMEOUT = 'queue-timeout';

const PROVISION_FAILED = 'provision-failed';

const CONTENT_LEFT_OUT = 'content-left-out';
const SECRET_REDACTED = 'secret-redacted';

export type SkipCode =
  | ReportedSkip
  | typeof QUEUE_TIMEOUT
  | typeof PROVISION_FAILED
  | typeof CONTENT_LEFT_OUT
  | typeof SECRET_REDACTED;

const MAX_SKIP_DETAIL = 2_000;

export interface StackSkip {
  readonly code: SkipCode;
  readonly detail: string | null;
  readonly attempts?: number;
}

export const skipOf = (code: string, detail: string | null): StackSkip => {
  if (!isOneOf(REPORTED_SKIPS, code)) {
    throw new InvalidStackCheckError(
      `was skipped for ${code}, which is not a reason a runner can report`,
    );
  }

  const trimmed = endOf(detail?.trim() ?? '', MAX_SKIP_DETAIL);

  return {
    code,
    detail: nonEmpty(trimmed) ? trimmed : null,
  };
};

export const parseStoredSkip = (
  code: string,
  detail: string | null,
  attempts: number | null,
): StackSkip => {
  switch (code) {
    case PROVISION_FAILED:
      return attempts === null
        ? { code: PROVISION_FAILED, detail }
        : { code: PROVISION_FAILED, detail, attempts };
    case QUEUE_TIMEOUT:
      return { code: QUEUE_TIMEOUT, detail };
    case CONTENT_LEFT_OUT:
      return { code: CONTENT_LEFT_OUT, detail };
    case SECRET_REDACTED:
      return { code: SECRET_REDACTED, detail };
    default:
      return skipOf(code, detail);
  }
};

export const provisionFailed = (
  failure: { readonly description: string },
  attempts: number,
): StackSkip => ({
  code: PROVISION_FAILED,
  detail: failure.description,
  attempts,
});

export const queueTimeout = (): StackSkip => ({
  code: QUEUE_TIMEOUT,
  detail: null,
});

const MAX_NAMED_FILES = 10;

/** Why a change that fails its check without the content of these files proves nothing. */
export const contentLeftOut = (paths: readonly string[]): StackSkip => ({
  code: CONTENT_LEFT_OUT,
  detail: [
    ...paths.slice(0, MAX_NAMED_FILES),
    ...(paths.length > MAX_NAMED_FILES
      ? [`and ${paths.length - MAX_NAMED_FILES} more`]
      : []),
  ].join('\n'),
});

export const secretRedacted = (): StackSkip => ({
  code: SECRET_REDACTED,
  detail: null,
});

type CheckOutcomeStatus = Exclude<CheckStatusView, 'waiting'>;

export interface CheckOutcome<
  S extends CheckOutcomeStatus = CheckOutcomeStatus,
> {
  readonly status: S;
  readonly skip: StackSkip | null;
  readonly whole: CheckedStep | null;
  readonly layers: readonly CheckedStep[];
  readonly checkedAt: Date;
}

export interface CheckEntry {
  readonly hunk: HunkId;
  readonly layer: LayerId;
}
