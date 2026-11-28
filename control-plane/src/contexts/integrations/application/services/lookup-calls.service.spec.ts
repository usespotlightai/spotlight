import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type {
  CallAttempt,
  CallAuth,
  IntegrationRuntimePort,
  ResolvedTool,
} from '@integrations/application/ports/integration-runtime.port';
import type { CallAuthResolver } from '@integrations/application/services/call-auth-resolver.service';
import {
  LOOKUP_CALLS_PER_READ,
  LookupCalls,
} from '@integrations/application/services/lookup-calls.service';
import { ActsAs } from '@integrations/domain/value-objects/acts-as.vo';
import { ApprovalNeeded } from '@integrations/domain/value-objects/approval-needed.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { Integration } from '@integrations/domain/value-objects/integration.vo';
import { MeteredUsage } from '@integrations/domain/value-objects/metered-usage.vo';
import { ProvidedTool } from '@integrations/domain/value-objects/provided-tool.vo';
import { ToolBacking } from '@integrations/domain/value-objects/tool-backing.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it, vi } from 'vitest';

const DECIDE = ToolName.of('clef.decide');

const decide = (
  shape: { readOnly?: boolean; approval?: ApprovalNeeded } = {},
): ProvidedTool =>
  ProvidedTool.of({
    integration: IntegrationKey.of('clef'),
    name: 'decide',
    description: 'Sorts a text into one of its labels',
    backing: ToolBacking.action('decide'),
    readOnly: shape.readOnly ?? true,
    approval: shape.approval ?? null,
    inputs: [
      {
        name: 'text',
        schema: InputSchema.ofType('string', null),
        description: null,
        required: true,
        defaulted: false,
        stdin: false,
      },
    ],
  });

const lookupsResolving = (
  provided: ProvidedTool | null,
  answer: CallAttempt = {
    kind: 'answered',
    output: { label: 'bug' },
    usage: null,
  },
) => {
  const attempted: unknown[] = [];
  const info = vi.fn();
  const warn = vi.fn();
  const count = vi.fn();
  const measure = vi.fn();
  const resolved: ResolvedTool | null = provided
    ? partial<ResolvedTool>({
        provided,
        integration: partial<Integration>({
          actsAs: ActsAs.team(),
          key: IntegrationKey.of('clef'),
        }),
        defaultFor: () => undefined,
        attempt: async (inputs) => {
          attempted.push(inputs);
          return answer;
        },
      })
    : null;

  return {
    attempted,
    info,
    warn,
    count,
    measure,
    lookups: new LookupCalls(
      partial<DefinedIntegrationsPort>({ ofTeam: async () => [] }),
      partial<IntegrationRuntimePort>({ lookupTool: async () => resolved }),
      partial<CallAuthResolver>({ of: async () => partial<CallAuth>({}) }),
      partial<LoggerPort>({ info, warn }),
      partial<TelemetryPort>({ count, measure }),
    ),
  };
};

const TEAM = TeamId.of('team_1');

describe('LookupCalls', () => {
  it('calls a read-only tool with the inputs the lookup wrote', async () => {
    const { lookups, attempted } = lookupsResolving(decide());

    await expect(
      lookups.forRead(TEAM).call(DECIDE, { text: 'The page crashes' }),
    ).resolves.toEqual({
      kind: 'answered',
      output: { label: 'bug' },
      usage: null,
    });
    expect(attempted).toEqual([{ text: 'The page crashes' }]);
  });

  it('refuses a tool that is not read-only, and never calls it', async () => {
    const { lookups, attempted } = lookupsResolving(
      decide({ readOnly: false }),
    );

    await expect(
      lookups.forRead(TEAM).call(DECIDE, { text: 'The page crashes' }),
    ).resolves.toEqual({
      kind: 'failed',
      usage: null,
      fact: {
        kind: 'blocked',
        reason:
          'calls clef.decide, which is not read-only. A lookup calls its tool on every event it reads',
      },
    });
    expect(attempted).toEqual([]);
  });

  it('refuses a tool that needs a person’s approval', async () => {
    const { lookups } = lookupsResolving(
      decide({
        approval: ApprovalNeeded.of({ because: 'It costs money' }, 'test'),
      }),
    );

    await expect(
      lookups.forRead(TEAM).call(DECIDE, { text: 'The page crashes' }),
    ).resolves.toEqual({
      kind: 'failed',
      usage: null,
      fact: {
        kind: 'blocked',
        reason:
          "calls clef.decide, which needs a person's approval before each call. A lookup cannot approve the call",
      },
    });
  });

  it('refuses a tool that no integration of the team offers', async () => {
    const { lookups } = lookupsResolving(null);

    await expect(lookups.forRead(TEAM).call(DECIDE, {})).resolves.toEqual({
      kind: 'failed',
      usage: null,
      fact: {
        kind: 'blocked',
        reason: 'names clef.decide, which no integration of the team offers',
      },
    });
  });

  it('fails without a call where the lookup leaves out an input the tool needs', async () => {
    const { lookups, attempted } = lookupsResolving(decide());

    await expect(lookups.forRead(TEAM).call(DECIDE, {})).resolves.toEqual({
      kind: 'failed',
      usage: null,
      fact: { kind: 'unknown', reason: 'clef.decide needs its text input' },
    });
    expect(attempted).toEqual([]);
  });

  it('meters a lookup call that reports what its model used', async () => {
    const usage = MeteredUsage.reported({
      model: 'clairic-1',
      inputTokens: 300,
      outputTokens: 40,
      cost: 0.002,
      currency: 'USD',
      unread: [],
    });
    const { lookups, info, count, measure } = lookupsResolving(decide(), {
      kind: 'answered',
      output: { label: 'bug' },
      usage,
    });

    await lookups.forRead(TEAM).call(DECIDE, { text: 'The page crashes' });

    const attributes = {
      'spotlight.integration': 'clef',
      'spotlight.tool': 'clef.decide',
      'spotlight.lookup_call.priced': 'yes',
      'spotlight.lookup_call.late': 'no',
    };

    expect(count).toHaveBeenCalledWith('spotlight.lookup_calls', attributes);
    expect(measure).toHaveBeenCalledWith('spotlight.lookup_call.tokens', 300, {
      ...attributes,
      'spotlight.lookup_call.direction': 'input',
    });
    expect(measure).toHaveBeenCalledWith('spotlight.lookup_call.tokens', 40, {
      ...attributes,
      'spotlight.lookup_call.direction': 'output',
    });
    expect(measure).toHaveBeenCalledWith('spotlight.lookup_call.cost', 0.002, {
      ...attributes,
      'spotlight.lookup_call.currency': 'USD',
    });
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({
        teamId: 'team_1',
        integration: 'clef',
        tool: 'clef.decide',
        inputTokens: 300,
        cost: { amount: 0.002, currency: 'USD' },
      }),
      'A lookup call used a model',
    );
  });

  it('warns with the fields a lookup call reported but could not be read', async () => {
    const { lookups, warn } = lookupsResolving(decide(), {
      kind: 'answered',
      output: { label: 'bug' },
      usage: MeteredUsage.reported({
        model: null,
        inputTokens: 300,
        outputTokens: null,
        cost: null,
        currency: null,
        unread: ['cost'],
      }),
    });

    await lookups.forRead(TEAM).call(DECIDE, { text: 'The page crashes' });

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ unread: ['cost'] }),
      'Could not read what a lookup call used',
    );
  });

  it('warns when the lookup call fails', async () => {
    const fact = {
      kind: 'upstream',
      status: 502,
      transient: true,
      reason: 'Bad gateway',
    } as const;
    const { lookups, warn, count } = lookupsResolving(decide(), {
      kind: 'failed',
      usage: null,
      fact,
    });

    await lookups.forRead(TEAM).call(DECIDE, { text: 'The page crashes' });

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ tool: 'clef.decide', failure: fact }),
      'A lookup call failed',
    );
    expect(count).not.toHaveBeenCalled();
  });

  it('meters what a lookup call that timed out used once its answer arrives', async () => {
    const usage = MeteredUsage.reported({
      model: 'clairic-1',
      inputTokens: 300,
      outputTokens: 40,
      cost: 0.002,
      currency: 'USD',
      unread: [],
    });
    let answer: (usage: MeteredUsage | null) => void = () => {};
    const late = new Promise<MeteredUsage | null>((resolve) => {
      answer = resolve;
    });
    const { lookups, warn, count, measure } = lookupsResolving(decide(), {
      kind: 'timed-out',
      late,
    });

    await lookups.forRead(TEAM).call(DECIDE, { text: 'The page crashes' });

    expect(count).toHaveBeenCalledExactlyOnceWith(
      'spotlight.lookup_call.timed_out',
      { 'spotlight.integration': 'clef', 'spotlight.tool': 'clef.decide' },
    );
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ tool: 'clef.decide' }),
      'A lookup call timed out, so what its model used is not known until its answer arrives',
    );

    answer(usage);
    await vi.waitFor(() =>
      expect(measure).toHaveBeenCalledWith(
        'spotlight.lookup_call.cost',
        0.002,
        expect.objectContaining({ 'spotlight.lookup_call.late': 'yes' }),
      ),
    );
    expect(count).toHaveBeenCalledWith(
      'spotlight.lookup_calls',
      expect.objectContaining({ 'spotlight.lookup_call.late': 'yes' }),
    );
  });

  it('calls no more tools than its limit in one read, and warns once', async () => {
    const { lookups, attempted, warn } = lookupsResolving(decide());
    const read = lookups.forRead(TEAM);
    const written = { text: 'The page crashes' };

    for (let call = 0; call < LOOKUP_CALLS_PER_READ; call++) {
      await read.call(DECIDE, written);
    }

    await expect(read.call(DECIDE, written)).resolves.toEqual({
      kind: 'limit-reached',
      limit: LOOKUP_CALLS_PER_READ,
    });
    await read.call(DECIDE, written);
    await lookups.forRead(TEAM).call(DECIDE, written);

    expect(attempted).toHaveLength(LOOKUP_CALLS_PER_READ + 1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ limit: LOOKUP_CALLS_PER_READ }),
      'A read reached its limit of lookup calls, so it did not read its other events',
    );
  });

  it('counts request lookups against the same limit as tool calls in one read, and warns once', async () => {
    const { lookups, attempted, warn } = lookupsResolving(decide());
    const read = lookups.forRead(TEAM);

    for (let call = 0; call < LOOKUP_CALLS_PER_READ - 1; call++) {
      expect(read.request()).toBe(true);
    }

    await expect(
      read.call(DECIDE, { text: 'The page crashes' }),
    ).resolves.toMatchObject({ kind: 'answered' });
    expect(read.request()).toBe(false);
    await expect(
      read.call(DECIDE, { text: 'The page crashes' }),
    ).resolves.toEqual({ kind: 'limit-reached', limit: LOOKUP_CALLS_PER_READ });
    expect(lookups.forRead(TEAM).request()).toBe(true);

    expect(attempted).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        lookup: 'request',
        limit: LOOKUP_CALLS_PER_READ,
      }),
      'A read reached its limit of lookup calls, so it did not read its other events',
    );
  });

  it('warns where the inputs of a lookup call could not be read', () => {
    const { lookups, warn } = lookupsResolving(decide());

    lookups.forRead(TEAM).unwritten(DECIDE, 'events[0].lookup.with.text');

    expect(warn).toHaveBeenCalledWith(
      {
        teamId: 'team_1',
        tool: 'clef.decide',
        at: 'events[0].lookup.with.text',
      },
      'Could not read the inputs of a lookup call, so the event was read without a lookup',
    );
  });
});
