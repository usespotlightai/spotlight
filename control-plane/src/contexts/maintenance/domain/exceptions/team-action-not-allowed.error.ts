import {
  TEAM_ACTIONS,
  type TeamAction,
} from '@maintenance/domain/value-objects/team-action';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TeamActionNotAllowedError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor(action: TeamAction) {
    super(
      `Only members of the team and workspace admins can ${TEAM_ACTIONS[action]}.`,
    );
    this.name = 'TeamActionNotAllowedError';
  }
}
