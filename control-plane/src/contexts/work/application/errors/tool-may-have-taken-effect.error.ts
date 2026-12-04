import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class ToolMayHaveTakenEffectError extends ApplicationError {
  readonly kind = 'conflict' as const;

  constructor(tool: string) {
    super(
      `This run used ${tool} before and Spotlight did not learn how it ended, so it sent nothing this time. It may already have taken effect: look before you go on.`,
    );
    this.name = 'ToolMayHaveTakenEffectError';
  }
}
