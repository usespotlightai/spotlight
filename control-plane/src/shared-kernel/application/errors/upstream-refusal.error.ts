import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';

/** A service gives Spotlight no access for a customer at all, whatever is asked of it, until that customer changes it. */
export class UpstreamRefusalError extends UpstreamError {
  constructor(operation: string, status: number) {
    super(operation, `${status}`, status);
    this.name = 'UpstreamRefusalError';
  }
}
