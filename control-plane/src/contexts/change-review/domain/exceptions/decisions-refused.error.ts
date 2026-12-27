import {
  DECISION_LIMITS,
  type DecisionRefusal,
} from '@change-review/domain/services/decision-policy';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

const REASONS: Record<DecisionRefusal, string> = {
  'works-no-task': 'Only runs linked to a task can record decisions.',
  'station-keeps-none':
    'Enable decisions for this station before recording a decision.',
  'reviews-pull-request':
    'A task that reviews a pull request keeps no decisions.',
  'task-merged':
    'Decisions are final once the pull request merges. Record them before merging.',
  'task-full': `A task can have up to ${DECISION_LIMITS.perTask} decisions. Closed, unmerged pull requests still count because reopening them restores their decisions. Keep only the decisions that shaped the change.`,
};

export class DecisionsRefusedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(readonly refusal: DecisionRefusal) {
    super(REASONS[refusal]);
    this.name = 'DecisionsRefusedError';
  }
}
