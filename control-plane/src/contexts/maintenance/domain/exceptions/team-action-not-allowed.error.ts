import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

const ACTIONS = {
  file: 'file its patterns',
  dismiss: 'dismiss its patterns',
  unlink: 'unlink its patterns',
  retract: 'retract or restore its corrections',
  sweep: 'sweep its lines for patterns',
} as const;

export type TeamAction = keyof typeof ACTIONS;

export class TeamActionNotAllowedError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor(action: TeamAction) {
    super(
      `Only members of the team and workspace admins can ${ACTIONS[action]}.`,
    );
    this.name = 'TeamActionNotAllowedError';
  }
}
