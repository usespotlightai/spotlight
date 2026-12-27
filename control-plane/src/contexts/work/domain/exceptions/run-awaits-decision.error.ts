import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class RunAwaitsDecisionError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(
    taskId: string,
    readonly runId: string,
  ) {
    super(
      `Run ${runId} for task ${taskId} needs an approval decision. Open the request in your inbox to approve or dismiss it.`,
    );
    this.name = 'RunAwaitsDecisionError';
  }
}
