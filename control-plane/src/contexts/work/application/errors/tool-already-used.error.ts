import { ApplicationError } from '@shared-kernel/application/errors/application-error';

const SHOWN = 500;

export class ToolAlreadyUsedError extends ApplicationError {
  readonly kind = 'conflict' as const;

  constructor(tool: string, earlier: unknown) {
    const answered = JSON.stringify(earlier ?? null);

    super(
      `This run already used ${tool}, with other inputs, so Spotlight sent nothing this time. It answered then: ${answered.length > SHOWN ? `${answered.slice(0, SHOWN)}…` : answered}`,
    );
    this.name = 'ToolAlreadyUsedError';
  }
}
