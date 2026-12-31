import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export type TeamAction = 'answer' | 'resolve' | 'reopen' | 'hold' | 'have-held';

const BECAUSE: Record<TeamAction, string> = {
  answer:
    'Only team members can reply. The first reply assigns the task to the sender.',
  resolve:
    'Only team members can resolve this request. Resolving it assigns the task to you.',
  reopen: 'Only team members can reopen this request.',
  'have-held':
    'Only team members can ask for a hold. It assigns the task to them.',
  hold: 'Only team members can send messages. Sending a message puts the task on hold and assigns it to you.',
};

export class NotOnTheTeamAskedError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor(taskId: string, action: TeamAction) {
    super(
      `Task ${taskId}: ${BECAUSE[action]} Workspace admins must also be team members.`,
    );
    this.name = 'NotOnTheTeamAskedError';
  }
}
