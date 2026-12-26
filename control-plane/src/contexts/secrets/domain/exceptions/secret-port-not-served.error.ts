import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SecretPortNotServedError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor(secretName: string, host: string, port: string) {
    super(
      `Secret ${secretName} is bound to ${host}, but only on port 443. Spotlight did not send it to port ${port}. Serve the address on port 443, and remove the port from the URL.`,
    );
    this.name = 'SecretPortNotServedError';
  }
}
