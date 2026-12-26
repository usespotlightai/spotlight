import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

// Never names what was given: it can be a key.
export class InvalidModelKeyError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor() {
    super(
      'This is not an Anthropic API key (sk-ant-api…) or an OpenAI API key (sk-proj-…).',
    );
    this.name = 'InvalidModelKeyError';
  }
}
