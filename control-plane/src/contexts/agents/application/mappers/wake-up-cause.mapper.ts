import type { WakeUpCauseView } from '@agents/application/contracts/wake-up.contract';
import type { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';

export const WakeUpCauseMapper = {
  toView({
    kind,
    subject,
    instruction,
    late,
    happened,
  }: WakeUpCause): WakeUpCauseView {
    return { kind, subject, instruction, late, happened };
  },
};
