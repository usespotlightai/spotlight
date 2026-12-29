import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { unknownOutcomeCheck } from '@work/application/rendering/unknown-outcome-check';

export class ToolMayHaveTakenEffectError extends ApplicationError {
  readonly kind = 'conflict' as const;

  // checksAt: when Spotlight can look up how the earlier call ended, for a tool that can.
  constructor(tool: string, checksAt: Date | null = null) {
    super(
      checksAt
        ? unknownOutcomeCheck(tool, checksAt)
        : `This run already requested ${tool}, but the outcome is unknown. Nothing was sent this time. Check whether the original call took effect before continuing.`,
    );
    this.name = 'ToolMayHaveTakenEffectError';
  }
}
