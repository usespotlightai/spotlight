import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InferredOutputSchemaVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(tool: string) {
    super(
      `Another request just inferred the response format for ${tool}. Try again.`,
    );
    this.name = 'InferredOutputSchemaVersionConflictError';
  }
}
