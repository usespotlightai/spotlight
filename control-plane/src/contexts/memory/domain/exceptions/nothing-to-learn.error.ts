import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export type NothingToLearnBecause =
  | 'not-in-an-agents-chat'
  | 'in-a-private-chat'
  | 'with-people-from-outside'
  | 'follows-text-from-outside'
  | 'task-from-outside'
  | 'teaches-nothing';

const BECAUSE: Readonly<Record<NothingToLearnBecause, string>> = {
  'not-in-an-agents-chat':
    'Only a named agent proposes a memory from a person’s answer, in its chat. In the run of a task, propose it without an answer.',
  'in-a-private-chat':
    'A private chat stays private, so nothing here becomes a memory. Ask the person to add it to the team’s memory files if the team needs it.',
  'with-people-from-outside':
    'This conversation has people from outside the team in it, so nothing here becomes a memory. You can propose it in your main chat.',
  'follows-text-from-outside':
    'Text from outside led to this run or this chat, so nothing here becomes a memory. You can propose it in your main chat, after a person writes there.',
  'task-from-outside':
    'Text from outside led to this task, so nothing on it becomes a memory until a person hands the task to an agent.',
  'teaches-nothing':
    'A memory comes only from what a person of the team wrote themself when they answered a question that you had, or corrected your answer.',
};

export class NothingToLearnError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(readonly because: NothingToLearnBecause) {
    super(BECAUSE[because]);
    this.name = 'NothingToLearnError';
  }
}
