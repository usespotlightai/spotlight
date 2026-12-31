import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

/** Why a run may not propose a memory from what a person wrote on a task. */
export type NothingToLearnBecause =
  | 'not-in-an-agents-chat'
  | 'with-people-from-outside'
  | 'follows-text-from-outside'
  | 'teaches-nothing';

const BECAUSE: Readonly<Record<NothingToLearnBecause, string>> = {
  'not-in-an-agents-chat':
    'Only a named agent proposes a memory from a person’s answer, in its chat. In the run of a task, propose it without an answer.',
  'with-people-from-outside':
    'This conversation has people from outside the team in it, so nothing here becomes a memory. You can propose it in your main chat.',
  'follows-text-from-outside':
    'This run follows text from outside, so it proposes no memory. You can propose it in a later run.',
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
