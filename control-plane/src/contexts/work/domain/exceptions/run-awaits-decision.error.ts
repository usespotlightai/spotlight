import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class RunAwaitsDecisionError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(
    taskId: string,
    readonly runId: string,
  ) {
    super(
      `The run ${runId} of task ${taskId} waits for a person to decide on an approval, which a message cannot answer. Decide it from its inbox item.`,
    );
    this.name = 'RunAwaitsDecisionError';
  }
}
