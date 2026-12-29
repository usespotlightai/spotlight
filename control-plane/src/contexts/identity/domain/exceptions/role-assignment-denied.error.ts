import type { RoleAssignmentDenial } from '@identity/domain/services/role-assignment';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

const MESSAGES: Record<Exclude<RoleAssignmentDenial, 'last-owner'>, string> = {
  'not-a-member': 'This person isn’t a workspace member.',
  'not-an-admin': 'Only owners and admins can change roles.',
  'not-below-you':
    'You can only change roles for members with a lower role than yours.',
  'your-own': 'You can’t change your own role.',
  'above-your-rank': 'You can’t assign a role higher than your own.',
  'not-an-admin-to-suspend':
    'Only owners and admins can suspend members or restore their access.',
  'suspend-your-own':
    'You can’t suspend yourself. Leave the workspace instead.',
  'suspend-above-your-rank':
    'Only an owner can suspend another owner or restore their access.',
  'suspended-member': 'Restore this member’s access first.',
};

export class RoleAssignmentDeniedError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor(readonly denial: Exclude<RoleAssignmentDenial, 'last-owner'>) {
    super(MESSAGES[denial]);
    this.name = 'RoleAssignmentDeniedError';
  }
}
