import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export type ConnectDenial = 'not-workspace-admin' | 'not-installation-admin';

const MESSAGES: Record<ConnectDenial, string> = {
  'not-workspace-admin': 'Only a workspace owner or admin can connect GitHub.',
  'not-installation-admin':
    'You need admin access to this GitHub installation.',
};

export class ConnectForbiddenError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor(readonly denial: ConnectDenial) {
    super(MESSAGES[denial]);
    this.name = 'ConnectForbiddenError';
  }
}
