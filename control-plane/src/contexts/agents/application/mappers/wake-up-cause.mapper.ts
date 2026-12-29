import type { WakeUpCauseView } from '@agents/application/contracts/wake-up.contract';
import type { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';

export const WakeUpCauseMapper = {
  toView({
    kind,
    key,
    subject,
    instruction,
    late,
    happened,
  }: WakeUpCause): WakeUpCauseView {
    return { kind, key, subject, instruction, late, happened };
  },
};
