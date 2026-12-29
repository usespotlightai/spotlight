import {
  LineSearchPolicy,
  SearchAgent,
  StationSearchOverride,
} from '@lines/domain/value-objects/search-policy.vo';
import type {
  LineSearchRow,
  StationSearchRow,
} from '@lines/infrastructure/persistence/drizzle/schemas/line.schema';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';

export const lineSearchRow = (
  policy: LineSearchPolicy | null,
): LineSearchRow | null => policy?.toPrimitives() ?? null;

export const stationSearchRow = (
  override: StationSearchOverride | null,
): StationSearchRow | null =>
  override && {
    enabled: override.enabled,
    ceiling: override.ceiling,
    period: override.period?.text ?? null,
    onAlert: override.onAlert,
    cooldown: override.cooldown?.text ?? null,
    agent: override.agent?.toPrimitives() ?? null,
    iterations: override.iterations,
    repeats: override.repeats,
    objective: override.objective,
    requestsPerDay: override.requestsPerDay,
    keep: override.keep,
  };

export const lineSearchOf = (
  row: LineSearchRow | null,
): LineSearchPolicy | null => row && LineSearchPolicy.of(row);

export const stationSearchOf = (
  row: StationSearchRow | null,
): StationSearchOverride | null =>
  row &&
  StationSearchOverride.of({
    ...row,
    agent: row.agent
      ? SearchAgent.of({
          harness: HarnessId.of(row.agent.harness),
          model: nonEmpty(row.agent.model)
            ? HarnessModel.of(row.agent.model)
            : null,
          effort: nonEmpty(row.agent.effort)
            ? Effort.of(row.agent.effort)
            : null,
        })
      : null,
  });
