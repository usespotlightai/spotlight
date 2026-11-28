import type {
  MeteredCall,
  MeteredCallsPort,
  MeterOutcome,
} from '@integrations/application/ports/metered-calls.port';
import type { RunAttemptRef } from '@integrations/domain/value-objects/run-attempt-ref.vo';
import type { ToolMetersPort } from '@runs/application/ports/tool-meters.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

export class MeteredCalls implements MeteredCallsPort {
  constructor(
    private readonly meters: ToolMetersPort,
    private readonly logger: LoggerPort,
  ) {}

  record(run: RunAttemptRef, call: MeteredCall): Promise<MeterOutcome> {
    const { usage } = call;

    if (usage.unread.length > 0) {
      this.logger.warn(
        {
          run: run.runId.value,
          integration: call.integration.value,
          tool: call.tool.value,
          unread: usage.unread,
        },
        'Could not read what a tool call used, so the call counts as unpriced',
      );
    }

    return this.meters.record(
      run.runId.value,
      {
        attempt: run.attempt,
        tool: call.tool.value,
        integration: call.integration.value,
        hook: call.hook?.value ?? null,
        model: usage.model,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cost: usage.cost ? { ...usage.cost } : null,
      },
      call.at,
    );
  }
}
