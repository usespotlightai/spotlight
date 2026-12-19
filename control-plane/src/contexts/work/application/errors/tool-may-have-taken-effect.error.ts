import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { unknownOutcomeCheck } from '@work/application/rendering/unknown-outcome-check';

export class ToolMayHaveTakenEffectError extends ApplicationError {
  readonly kind = 'conflict' as const;

  // checksAt: when Spotlight can look up how the earlier call ended, for a tool that can.
  constructor(tool: string, checksAt: Date | null = null) {
    super(
      checksAt
        ? unknownOutcomeCheck(tool, checksAt)
        : `This run used ${tool} before and Spotlight did not learn how it ended, so it sent nothing this time. It may already have taken effect: look before you go on.`,
    );
    this.name = 'ToolMayHaveTakenEffectError';
  }
}
