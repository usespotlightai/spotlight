import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type {
  CallAttempt,
  IntegrationRuntimePort,
} from '@integrations/application/ports/integration-runtime.port';
import type {
  LookupAttempt,
  LookupCalling,
  LookupCallsPort,
} from '@integrations/application/ports/lookup-calls.port';
import type { CallAuthResolver } from '@integrations/application/services/call-auth-resolver.service';
import { measureModelUsage } from '@integrations/application/services/model-usage-metrics';
import { InvalidToolInputsError } from '@integrations/domain/exceptions/invalid-tool-inputs.error';
import {
  personlessCallDenial,
  unofferedTool,
} from '@integrations/domain/services/personless-calls';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { MeteredUsage } from '@integrations/domain/value-objects/metered-usage.vo';
import { ToolInputs } from '@integrations/domain/value-objects/tool-inputs.vo';
import type { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

const WITHIN_MS = 30_000;

export const LOOKUP_CALLS_PER_READ = 20;

const LOOKUP_CALLS = {
  calls: 'spotlight.lookup_calls',
  per: 'spotlight.lookup_call',
};
const LOOKUP_TIMED_OUT_METRIC = 'spotlight.lookup_call.timed_out';

const blocked = (reason: string): CallAttempt => ({
  kind: 'failed',
  fact: { kind: 'blocked', reason },
  usage: null,
});

export class LookupCalls implements LookupCallsPort {
  constructor(
    private readonly defined: DefinedIntegrationsPort,
    private readonly integrations: IntegrationRuntimePort,
    private readonly callAuth: CallAuthResolver,
    private readonly logger: LoggerPort,
    private readonly telemetry: TelemetryPort,
  ) {}

  forRead(teamId: TeamId): LookupCalling {
    let lookups = 0;
    const within = (lookup: string): boolean => {
      lookups += 1;

      if (lookups === LOOKUP_CALLS_PER_READ + 1) {
        this.logger.warn(
          { teamId: teamId.value, lookup, limit: LOOKUP_CALLS_PER_READ },
          'A read reached its limit of lookup calls, so it did not read its other events',
        );
      }

      return lookups <= LOOKUP_CALLS_PER_READ;
    };

    return {
      call: async (tool, written): Promise<LookupAttempt> =>
        within(tool.value)
          ? this.called(teamId, tool, written)
          : { kind: 'limit-reached', limit: LOOKUP_CALLS_PER_READ },
      request: () => within('request'),
      unwritten: (tool, at) => {
        this.logger.warn(
          { teamId: teamId.value, tool: tool.value, at },
          'Could not read the inputs of a lookup call, so the event was read without a lookup',
        );
      },
    };
  }

  private async called(
    teamId: TeamId,
    tool: ToolName,
    written: unknown,
  ): Promise<CallAttempt> {
    const resolved = await this.integrations.lookupTool(
      await this.defined.ofTeam(teamId),
      tool,
      teamId,
    );

    if (!resolved) {
      return blocked(unofferedTool(tool));
    }

    const denial = personlessCallDenial(
      'lookup',
      resolved.provided,
      resolved.integration.actsAs,
    );

    if (nonEmpty(denial)) {
      return blocked(denial);
    }

    let inputs: ToolInputs;

    try {
      inputs = ToolInputs.of(resolved.provided, written, (name) =>
        resolved.defaultFor(name),
      );
    } catch (error) {
      if (!(error instanceof InvalidToolInputsError)) {
        throw error;
      }

      return {
        kind: 'failed',
        fact: { kind: 'unknown', reason: error.because },
        usage: null,
      };
    }

    const attempt = await resolved.attempt(
      inputs.values,
      await this.callAuth.of(teamId, resolved.integration),
      WITHIN_MS,
    );

    if (attempt.kind === 'failed') {
      this.logger.warn(
        {
          teamId: teamId.value,
          integration: resolved.integration.key.value,
          tool: tool.value,
          failure: attempt.fact,
        },
        'A lookup call failed',
      );
    }

    if (attempt.kind === 'timed-out') {
      this.timedOut(teamId, resolved.integration.key, tool, attempt.late);
    } else if (attempt.usage) {
      this.metered(teamId, resolved.integration.key, tool, attempt.usage, 'no');
    }

    return attempt;
  }

  private timedOut(
    teamId: TeamId,
    integration: IntegrationKey,
    tool: ToolName,
    late: Promise<MeteredUsage | null>,
  ): void {
    this.telemetry.count(LOOKUP_TIMED_OUT_METRIC, {
      'spotlight.integration': integration.value,
      'spotlight.tool': tool.value,
    });
    this.logger.warn(
      {
        teamId: teamId.value,
        integration: integration.value,
        tool: tool.value,
      },
      'A lookup call timed out, so what its model used is not known until its answer arrives',
    );

    void late.then((usage) => {
      if (usage) {
        this.metered(teamId, integration, tool, usage, 'yes');
      }
    });
  }

  private metered(
    teamId: TeamId,
    integration: IntegrationKey,
    tool: ToolName,
    usage: MeteredUsage,
    late: 'yes' | 'no',
  ): void {
    measureModelUsage(
      this.telemetry,
      LOOKUP_CALLS,
      {
        'spotlight.integration': integration.value,
        'spotlight.tool': tool.value,
        'spotlight.lookup_call.late': late,
      },
      usage,
    );

    this.logger.info(
      {
        teamId: teamId.value,
        integration: integration.value,
        tool: tool.value,
        model: usage.model,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cost: usage.cost,
        late,
      },
      'A lookup call used a model',
    );

    if (usage.unread.length > 0) {
      this.logger.warn(
        {
          teamId: teamId.value,
          integration: integration.value,
          tool: tool.value,
          unread: usage.unread,
        },
        'Could not read what a lookup call used',
      );
    }
  }
}
