import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SkillDefinitionVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(key: string) {
    super(`Skill ${key} has changed. Reload and try again.`);
    this.name = 'SkillDefinitionVersionConflictError';
  }
}
