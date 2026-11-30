import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';

// GitHub refused to say a login's role on a repository: the installation is
// missing the permission, so belonging cannot be told beyond the webhook's
// author_association.
export class CollaboratorRoleUnreadableError extends UpstreamError {
  constructor(operation: string, reason: string) {
    super(operation, reason, 403, false);
    this.name = 'CollaboratorRoleUnreadableError';
  }
}
