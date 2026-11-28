import type { MeteredUsage } from '@integrations/domain/value-objects/metered-usage.vo';
import type {
  MetricAttributes,
  TelemetryPort,
} from '@shared-kernel/application/ports/telemetry.port';

export interface UsageMetrics {
  readonly calls: string;
  readonly per: string;
}

export const measureModelUsage = (
  telemetry: TelemetryPort,
  metrics: UsageMetrics,
  attributes: MetricAttributes,
  usage: MeteredUsage,
): void => {
  const priced: MetricAttributes = {
    ...attributes,
    [`${metrics.per}.priced`]: usage.cost ? 'yes' : 'no',
  };

  telemetry.count(metrics.calls, priced);

  for (const [direction, tokens] of [
    ['input', usage.inputTokens],
    ['output', usage.outputTokens],
  ] as const) {
    if (tokens !== null) {
      telemetry.measure(`${metrics.per}.tokens`, tokens, {
        ...priced,
        [`${metrics.per}.direction`]: direction,
      });
    }
  }

  if (usage.cost) {
    telemetry.measure(`${metrics.per}.cost`, usage.cost.amount, {
      ...priced,
      [`${metrics.per}.currency`]: usage.cost.currency,
    });
  }
};
