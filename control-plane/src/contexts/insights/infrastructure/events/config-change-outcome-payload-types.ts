import { ConfigChangeOutcomeClosed } from '@insights/domain/events/config-change-outcome-closed.event';
import { ConfigChangeOutcomeConcluded } from '@insights/domain/events/config-change-outcome-concluded.event';
import { ConfigChangeOutcomeOpened } from '@insights/domain/events/config-change-outcome-opened.event';
import { ConfigChangeOutcomeId } from '@insights/domain/value-objects/config-change-outcome-id.vo';

export const CONFIG_CHANGE_OUTCOME_PAYLOAD_TYPES = [
  ConfigChangeOutcomeId,
  ConfigChangeOutcomeOpened,
  ConfigChangeOutcomeClosed,
  ConfigChangeOutcomeConcluded,
] as const;
