import { measureModelUsage } from '@integrations/application/services/model-usage-metrics';
import type { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { MeteredUsage } from '@integrations/domain/value-objects/metered-usage.vo';
import type { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';

const UNMETERED_CALLS = {
  calls: 'spotlight.unmetered_calls',
  per: 'spotlight.unmetered_call',
};

type UnmeteredReason = 'no-run' | 'after-usage';

export interface UnmeteredCall {
  readonly integration: IntegrationKey;
  readonly tool: ToolName;
  readonly hook: HookKey | null;
  readonly usage: MeteredUsage;
  readonly because: UnmeteredReason;
}

export class UnmeteredCalls {
  constructor(
    private readonly telemetry: TelemetryPort,
    private readonly logger: LoggerPort,
  ) {}

  noticed(call: UnmeteredCall, ids: Readonly<Record<string, unknown>>): void {
    const { usage } = call;

    measureModelUsage(
      this.telemetry,
      UNMETERED_CALLS,
      {
        'spotlight.integration': call.integration.value,
        'spotlight.tool': call.tool.value,
        'spotlight.unmetered_call.caller': call.hook ? 'hook' : 'agent',
        'spotlight.unmetered_call.reason': call.because,
      },
      usage,
    );

    this.logger.info(
      {
        ...ids,
        integration: call.integration.value,
        tool: call.tool.value,
        hook: call.hook?.value ?? null,
        because: call.because,
        model: usage.model,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cost: usage.cost,
      },
      call.because === 'no-run'
        ? 'A tool call used a model outside a run, so no run counts it'
        : 'A tool call used a model after its run stopped taking usage, so no run counts it',
    );
  }
}
