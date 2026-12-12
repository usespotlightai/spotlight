import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';

/** A service's API allowance for Spotlight is spent, or kept for live work, until it resets: no fault, to try again then. */
export class UpstreamLimitError extends UpstreamError {
  constructor(
    operation: string,
    readonly resetsAt: Date,
    status: number | null = null,
  ) {
    super(
      operation,
      `the API limit resets at ${resetsAt.toISOString().slice(11, 16)} UTC`,
      status,
      true,
    );
    this.name = 'UpstreamLimitError';
  }
}
