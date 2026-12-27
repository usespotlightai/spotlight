import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class AgentChangeNotAllowedError extends DomainError {
  readonly kind = 'not-allowed' as const;

  private constructor(message: string) {
    super(message);
    this.name = 'AgentChangeNotAllowedError';
  }

  static outsideTeam(): AgentChangeNotAllowedError {
    return new AgentChangeNotAllowedError(
      'Only members of its team can add, change or pause an agent.',
    );
  }

  static forAdmins(): AgentChangeNotAllowedError {
    return new AgentChangeNotAllowedError(
      'Only workspace admins can change an agent’s tools, lines and ceiling, or delete it.',
    );
  }

  static membersOnly(): AgentChangeNotAllowedError {
    return new AgentChangeNotAllowedError(
      'Only members of its team can read an agent’s notebook.',
    );
  }
}
