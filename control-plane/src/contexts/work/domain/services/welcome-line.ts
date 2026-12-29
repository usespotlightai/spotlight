import { LineRole } from '@shared-kernel/domain/value-objects/line-role.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';

// The team's delivery line, also where a person made it before the built-in ones opened. A line without that role can have the built-in key instead, and then it is the one.
export const welcomeLineOf = (lines: readonly LineMap[]): LineMap | null =>
  lines.find((each) => each.role?.equals(LineRole.DELIVERY) === true) ??
  lines.find((each) => each.hasBuiltInDeliveryKey) ??
  null;
