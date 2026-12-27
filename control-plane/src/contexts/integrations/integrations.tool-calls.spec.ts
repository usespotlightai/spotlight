import {
  scopedTo,
  unscoped,
} from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import type { WorkspaceOutboundScopePort } from '@identity/application/ports/workspace-outbound-scope.port';
import { RecordToolOutputHandler } from '@integrations/application/commands/handlers/record-tool-output.handler';
import type { ToolCallInputs } from '@integrations/application/dto/declared-tool.dto';
import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type { InboxLinksPort } from '@integrations/application/ports/inbox-links.port';
import type {
  MeteredCall,
  MeteredCallsPort,
} from '@integrations/application/ports/metered-calls.port';
import { noFiles } from '@integrations/application/ports/notice-file-reader.fake-spec';
import type { OAuth2ClientsPort } from '@integrations/application/ports/oauth2-clients.port';
import type { OutboundLimitsPort } from '@integrations/application/ports/outbound-limits.port';
import { ResolveToolForRun } from '@integrations/application/services/resolve-tool-for-run.service';
import { UnmeteredCalls } from '@integrations/application/services/unmetered-calls.service';
import { PersonToolPolicy } from '@integrations/domain/aggregates/person-tool-policy.aggregate';
import { SpecDocument } from '@integrations/domain/aggregates/spec-document.aggregate';
import { ContentHash } from '@integrations/domain/value-objects/content-hash.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { PersonToolRule } from '@integrations/domain/value-objects/person-tool-rule.vo';
import { SpecOperation } from '@integrations/domain/value-objects/spec-operation.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import { IntegrationToolCalls } from '@integrations/infrastructure/acl/integration-tool-calls.adapter';
import { CompiledIntegrationRuntime } from '@integrations/infrastructure/integrations/compiled-integration.runtime';
import { IntegrationReader } from '@integrations/infrastructure/integrations/integration.reader';
import type { OAuth2Exchange } from '@integrations/infrastructure/integrations/oauth2-exchange';
import {
  HttpOutbound,
  type OutboundResult,
} from '@integrations/infrastructure/outbound/http-outbound';
import { noNetwork } from '@integrations/infrastructure/outbound/network-outbound.fake-spec';
import { unlimited } from '@integrations/infrastructure/outbound/outbound-limits.fake-spec';
import { allowingOutbound } from '@integrations/infrastructure/outbound/outbound-policy.fake-spec';
import { clientsFrom } from '@integrations/integrations.clients.fake-spec';
import { defined } from '@integrations/integrations.definitions.fake-spec';
import { operationsContaining } from '@integrations/integrations.documents.fake-spec';
import {
  InMemoryInferredOutputSchemas,
  inferringInto,
} from '@integrations/integrations.inferred.fake-spec';
import {
  callingNoServer,
  discoveringNothing,
} from '@integrations/integrations.mcp.fake-spec';
import {
  InMemoryPersonToolPolicies,
  personRulesFrom,
} from '@integrations/integrations.policies.fake-spec';
import {
  callAt,
  headersOf,
} from '@integrations/integrations.requests.fake-spec';
import {
  callAuthFor,
  injecting,
} from '@integrations/integrations.secrets.fake-spec';
import {
  answerOf,
  resolvedTool,
} from '@integrations/integrations.tool-answers.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import {
  LINE_OF_WORDS,
  LONG_LINE,
} from '@platform/expressions/long-evaluation.fake-spec';
import { fieldOf } from '@platform/json/field-of';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { IntegrationTaskViewDto } from '@work/application/dto/integration-task-view.dto';
import type { RunAttemptDto } from '@work/application/ports/integration-tool-calls.port';
import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';
import { parse as parseYaml } from 'yaml';

const METERED_AT = new Date('2026-11-27T10:00:00Z');

const integrationToolCalls = (
  ...[
    defined,
    runtime,
    auth,
    inferring,
    personRules,
    links,
    meters,
    telemetry,
  ]: [
    ConstructorParameters<typeof ResolveToolForRun>[0],
    ConstructorParameters<typeof ResolveToolForRun>[1],
    ConstructorParameters<typeof ResolveToolForRun>[2],
    ConstructorParameters<typeof RecordToolOutputHandler>[0],
    ConstructorParameters<typeof ResolveToolForRun>[3],
    ConstructorParameters<typeof ResolveToolForRun>[4],
    MeteredCallsPort?,
    TelemetryPort?,
  ]
) =>
  new IntegrationToolCalls(
    new ResolveToolForRun(
      defined,
      runtime,
      auth,
      personRules,
      links,
      new RecordToolOutputHandler(inferring),
      meters ?? { record: async () => 'journalled' },
      new UnmeteredCalls(
        telemetry ??
          partial<TelemetryPort>({ count: () => {}, measure: () => {} }),
        { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
      ),
      partial<ClockPort>({ now: () => METERED_AT }),
      { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    ),
  );

const NO_LINKS = partial<InboxLinksPort>({
  task: async () => 'https://app.example/tasks/task_1',
});

const expressions = new CelExpressionEngine();

const ATTEMPT: RunAttemptDto = { runId: 'run_1', attempt: 2 };

const runtimeWith = (
  outbound: Partial<HttpOutbound>,
  exchange: Partial<OAuth2Exchange> = {},
  clients: OAuth2ClientsPort = clientsFrom(),
  limits: OutboundLimitsPort = unlimited,
) =>
  new CompiledIntegrationRuntime(
    new IntegrationReader(expressions, operationsContaining()),
    partial<HttpOutbound>(outbound),
    clients,
    partial<OAuth2Exchange>(exchange),
    discoveringNothing(),
    callingNoServer(),
    limits,
    unscoped,
    noNetwork,
    noFiles,
  );

const LINEAR = `integration: linear
actions:
  comment:
    request:
      method: POST
      url: https://api.linear.app/graphql
      body:
        issue: '\${{ inputs.issue }}'
        body: '\${{ inputs.body }}'
        count: '\${{ has(inputs.count) ? inputs.count : 0 }}'
      capture:
        url: '\${{ response.url }}'
tools:
  comment:
    action: comment
    description: Comment on the Linear issue this task came from.
    inputs:
      issue:
        default: '\${{ task.marks["linear.issue"] }}'
        required: true
      body:
        required: true
        stdin: true
      count:
        type: number
    output: '\${{ capture.url }}'
`;

const task = (marked = true): IntegrationTaskViewDto => ({
  taskId: 'task_1',
  workspaceId: 'ws_1',
  teamId: 'team_1',
  title: 'Drain the queue',
  pullRequests: [],
  line: 'delivery',
  station: 'Implementation',
  stationKey: 'implementation',
  marks: marked ? { 'linear.issue': 'ENG-12' } : {},
  waiting: null,
});

const using = (
  reply: OutboundResult = {
    ok: true,
    status: 200,
    response: { url: 'https://linear.app/acme/issue/ENG-12#comment-1' },
    capture: { url: 'https://linear.app/acme/issue/ENG-12#comment-1' },
  },
  over: {
    file?: string;
    schemas?: InMemoryInferredOutputSchemas;
    policies?: InMemoryPersonToolPolicies;
    limits?: OutboundLimitsPort;
    meters?: MeteredCallsPort;
    telemetry?: TelemetryPort;
  } = {},
) => {
  const run = vi.fn(
    async (_action: unknown, _against: Record<string, unknown>) => reply,
  );
  const schemas = over.schemas ?? new InMemoryInferredOutputSchemas();

  const tools = integrationToolCalls(
    partial<DefinedIntegrationsPort>({
      ofTeam: vi.fn(async () => [defined(over.file ?? LINEAR)]),
    }),
    runtimeWith({ run }, undefined, undefined, over.limits),
    callAuthFor(),
    inferringInto(schemas),
    personRulesFrom(over.policies),
    NO_LINKS,
    over.meters,
    over.telemetry,
  );

  const resolving = (tool: string, marked = true) =>
    tools.resolve(tool, task(marked), ATTEMPT, null);

  const comment = async (inputs: ToolCallInputs, marked = true) => {
    const resolved = await resolvedTool(resolving('linear.comment', marked));

    return answerOf(resolved.call(inputs));
  };

  return { resolving, run, comment, schemas, tools };
};

const usingApproved = () =>
  using(undefined, {
    file: LINEAR.replace(
      '    action: comment\n',
      '    action: comment\n    approval:\n      because: It posts publicly, under the team’s name.\n',
    ),
  });

const CLAIRIC = `integration: clairic
actions:
  extract:
    request:
      method: POST
      url: https://api.cloudflare.com/client/v4/accounts/acme/ai/run/clairic
      body:
        prompt: '\${{ inputs.text }}'
    usage:
      inputTokens: '\${{ response.result.usage.prompt_tokens }}'
      outputTokens: '\${{ response.result.usage.completion_tokens }}'
      cost: '\${{ double(response.result.usage.prompt_tokens) * 0.000001 }}'
      currency: USD
      model: clairic-extract-1
tools:
  extract:
    action: extract
    description: Extract the fields of a bug report.
    inputs:
      text:
        required: true
    output: '\${{ response.result.response }}'
`;

const clairicAnswering = (
  usage: Readonly<Record<string, unknown>>,
  status = 200,
) => {
  const recorded: MeteredCall[] = [];
  const { tools } = using(
    {
      ok: status < 400,
      status,
      response: { result: { response: 'a crash on save', usage } },
      capture: {},
    },
    {
      file: CLAIRIC,
      meters: {
        record: async (run, call) => {
          expect(run.runId.value).toBe(ATTEMPT.runId);
          expect(run.attempt).toBe(ATTEMPT.attempt);
          recorded.push(call);

          return 'journalled';
        },
      },
    },
  );

  const called = async () => {
    const resolved = await resolvedTool(
      tools.resolve('clairic.extract', task(), ATTEMPT, null),
    );

    return resolved.call({ text: 'It crashes when I save.' });
  };
  const extract = async () => answerOf(called());

  return { extract, called, recorded };
};

describe('a tool whose action reports what its model used', () => {
  it('measures what a call used when no run takes its usage', async () => {
    const count = vi.fn();
    const measure = vi.fn();
    const { tools } = using(
      {
        ok: true,
        status: 200,
        response: {
          result: {
            response: 'a crash on save',
            usage: { prompt_tokens: 1_000, completion_tokens: 30 },
          },
        },
        capture: {},
      },
      {
        file: CLAIRIC,
        meters: { record: async () => 'no-run' },
        telemetry: partial<TelemetryPort>({ count, measure }),
      },
    );
    const resolved = await resolvedTool(
      tools.resolve('clairic.extract', task(), ATTEMPT, null),
    );

    await resolved.call({ text: 'It crashes when I save.' });

    const attributes = {
      'spotlight.integration': 'clairic',
      'spotlight.tool': 'clairic.extract',
      'spotlight.unmetered_call.caller': 'agent',
      'spotlight.unmetered_call.reason': 'no-run',
      'spotlight.unmetered_call.priced': 'yes',
    };
    expect(count).toHaveBeenCalledWith('spotlight.unmetered_calls', attributes);
    expect(measure).toHaveBeenCalledWith(
      'spotlight.unmetered_call.tokens',
      1_000,
      {
        ...attributes,
        'spotlight.unmetered_call.direction': 'input',
      },
    );
    expect(measure).toHaveBeenCalledWith(
      'spotlight.unmetered_call.cost',
      0.001,
      {
        ...attributes,
        'spotlight.unmetered_call.currency': 'USD',
      },
    );
  });

  it('records the tokens and cost against the run attempt that called it', async () => {
    const { extract, recorded } = clairicAnswering({
      prompt_tokens: 1_000,
      completion_tokens: 30,
    });

    await expect(extract()).resolves.toBe('a crash on save');
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.tool.value).toBe('clairic.extract');
    expect(recorded[0]?.integration.value).toBe('clairic');
    expect(recorded[0]?.hook).toBeNull();
    expect(recorded[0]?.at).toEqual(METERED_AT);
    expect(recorded[0]?.usage).toEqual({
      model: 'clairic-extract-1',
      inputTokens: 1_000,
      outputTokens: 30,
      cost: { amount: 0.001, currency: 'USD' },
      unread: [],
    });
  });

  it('answers and records an unpriced call when the response does not say what it used', async () => {
    const { extract, recorded } = clairicAnswering({ prompt_tokens: 'lots' });

    await expect(extract()).resolves.toBe('a crash on save');
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.usage).toMatchObject({
      inputTokens: null,
      outputTokens: null,
      cost: null,
      unread: ['cost', 'input_tokens', 'output_tokens'],
    });
  });
});

describe('a tool whose action reports what its model used, when the call fails', () => {
  it('records what the failed call used, read from its response', async () => {
    const { called, recorded } = clairicAnswering(
      { prompt_tokens: 1_000, completion_tokens: 0 },
      500,
    );

    await expect(called()).resolves.toMatchObject({ outcome: 'failed' });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.usage).toMatchObject({
      inputTokens: 1_000,
      outputTokens: 0,
      cost: { amount: 0.001, currency: 'USD' },
    });
  });
});

describe('IntegrationToolCalls', () => {
  it('resolves a tool the team’s integrations declare, as they declare it', async () => {
    const resolved = await using().resolving('linear.comment');

    expect(resolved?.declared.tool).toBe('linear.comment');
    expect(resolved?.declared.inputs.map((each) => each.name)).toEqual([
      'issue',
      'body',
      'count',
    ]);
  });

  it('works for an agent without a task, whose fields then read as empty', async () => {
    const { tools, run } = using();
    const resolved = await resolvedTool(
      tools.resolveWithoutTask(
        'linear.comment',
        { teamId: 'team_1', workspaceId: 'ws_1' },
        ATTEMPT,
        null,
      ),
    );

    await answerOf(resolved.call({ issue: 'ENG-9', body: 'Done.' }));
    expect(callAt(run)[1]).toMatchObject({
      inputs: { issue: 'ENG-9', body: 'Done.' },
      task: { title: '', marks: {} },
    });
  });

  it('carries no approval where the file requests none', async () => {
    const resolved = await using().resolving('linear.comment');

    expect(resolved?.declared.approval).toBeNull();
  });

  it('carries into Work the approval a tool may only be used with', async () => {
    const resolved = await usingApproved().resolving('linear.comment');

    expect(resolved?.declared.approval).toEqual({
      because: 'It posts publicly, under the team’s name.',
    });
  });

  it('makes the call the tool’s action describes, and answers with its output', async () => {
    const { comment, run } = using();

    await expect(
      comment({
        issue: 'ENG-7',
        body: 'Fixed in the queue worker.',
        count: 2,
      }),
    ).resolves.toBe('https://linear.app/acme/issue/ENG-12#comment-1');

    const [, against] = run.mock.calls[0];
    expect(against).toMatchObject({
      task: {
        line: 'delivery',
        station: 'Implementation',
        stationKey: 'implementation',
        marks: { 'linear.issue': 'ENG-12' },
      },
      inputs: { issue: 'ENG-7', body: 'Fixed in the queue worker.', count: 2 },
    });
  });

  it('sends nothing when the workspace calls other services too often, and says so', async () => {
    const { comment, run } = using(undefined, {
      limits: { perSecond: 50, take: async () => false },
    });

    await expect(
      comment({ issue: 'ENG-7', body: 'Fixed.', count: 1 }),
    ).rejects.toThrow(
      'calling a service: this workspace sends more than 50 requests each second to other services',
    );
    expect(run).not.toHaveBeenCalled();
  });

  describe('an action that injects a secret', () => {
    const INJECTS_A_SECRET = LINEAR.replace(
      '      url: https://api.linear.app/graphql\n',
      '      url: https://api.linear.app/graphql\n      auth:\n        secrets: [secret.LINEAR_API_KEY]\n',
    );

    const injectingAction = (
      bound: Parameters<typeof injecting>[0],
      allowed: readonly string[] = ['api.linear.app'],
    ) => {
      const fetch = vi.fn<typeof globalThis.fetch>(
        async () =>
          new Response(JSON.stringify({ url: 'https://linear.app/c/1' }), {
            status: 200,
          }),
      );
      const secrets = injecting(bound);
      const tools = integrationToolCalls(
        partial<DefinedIntegrationsPort>({
          ofTeam: vi.fn(async () => [defined(INJECTS_A_SECRET)]),
        }),
        runtimeWith(new HttpOutbound(allowingOutbound(allowed), fetch)),
        callAuthFor(secrets.injection),
        inferringInto(),
        personRulesFrom(),
        NO_LINKS,
      );

      const comment = async () => {
        const resolved = await resolvedTool(
          tools.resolve('linear.comment', task(), ATTEMPT, null),
        );

        return answerOf(resolved.call({ issue: 'ENG-12', body: 'Fixed.' }));
      };

      return { comment, fetch, ...secrets };
    };

    const sentHeaders = (fetch: Mock<typeof globalThis.fetch>) =>
      headersOf(callAt(fetch)[1]);

    it('calls the host and injects a secret bound to it', async () => {
      const { comment, fetch } = injectingAction({
        LINEAR_API_KEY: { host: 'api.linear.app', value: 'lin_api_1' },
      });

      await comment();

      expect(sentHeaders(fetch).authorization).toBe('lin_api_1');
    });

    it('grants the run’s current attempt only the secrets that the tool’s action injects', async () => {
      const { comment, grant, forRun } = injectingAction({
        LINEAR_API_KEY: { host: 'api.linear.app', value: 'lin_api_1' },
      });

      await comment();

      expect(grant).toHaveBeenCalledWith({
        workspaceId: 'ws_1',
        runId: 'run_1',
        attempt: 2,
        secrets: ['LINEAR_API_KEY'],
      });
      expect(forRun).toHaveBeenCalledWith({
        workspaceId: 'ws_1',
        runId: 'run_1',
        attempt: 2,
        secrets: ['LINEAR_API_KEY'],
        url: 'https://api.linear.app/graphql',
      });
    });

    it('sends nothing where the secret is bound to another host', async () => {
      const { comment, fetch } = injectingAction({
        LINEAR_API_KEY: { host: 'api.example.com', value: 'lin_api_1' },
      });

      await expect(comment()).rejects.toMatchObject({
        failure: { blocked: true },
      });
      expect(fetch).not.toHaveBeenCalled();
    });

    it('sends nothing where the workspace has no such secret', async () => {
      const { comment, fetch } = injectingAction({});

      await expect(comment()).rejects.toThrow(
        'Secret LINEAR_API_KEY not found. Please create it first.',
      );
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  it('carries no secret into an action that injects none', async () => {
    const { comment, run } = using();

    await comment({ body: 'x' });

    const [, against] = run.mock.calls[0];
    expect(against).not.toHaveProperty('secret');
  });

  it('infers what the tool answered, and only from a call that succeeded', async () => {
    const { comment, schemas } = using();

    await comment({ body: 'Fixed.' });

    const output = await vi.waitFor(async () => {
      const stored = await schemas.of(
        TeamId.of('team_1'),
        ToolName.of('linear.comment'),
      );
      expect(stored).toBeDefined();
      return stored;
    });
    expect(output?.tool.value).toBe('linear.comment');
    expect(output?.shape.schema).toEqual({ type: 'string' });

    const failingService = using({
      ok: false,
      status: 500,
      response: null,
      capture: {},
    });
    await expect(failingService.comment({ body: 'Fixed.' })).rejects.toThrow(
      'the integration answered 500',
    );
    expect(
      await failingService.schemas.of(
        TeamId.of('team_1'),
        ToolName.of('linear.comment'),
      ),
    ).toBeNull();
  });

  it('answers the call even when what it answered cannot be inferred', async () => {
    const schemas = new InMemoryInferredOutputSchemas();
    vi.spyOn(schemas, 'save').mockRejectedValue(new Error('database gone'));

    await expect(
      using(undefined, { schemas: schemas }).comment({ body: 'Fixed.' }),
    ).resolves.toBe('https://linear.app/acme/issue/ENG-12#comment-1');
  });

  it('ignores a person’s rule where the call acts with the team’s connection', async () => {
    const policies = new InMemoryPersonToolPolicies();
    await policies.save(
      PersonToolPolicy.none({
        teamId: TeamId.of('team_1'),
        personId: UserId.of('user_alice'),
        integration: IntegrationKey.of('linear'),
      }).set(ToolName.of('linear.comment'), PersonToolRule.of('blocked')),
    );
    const { tools } = using(undefined, { policies });

    const resolved = await tools.resolve(
      'linear.comment',
      task(),
      ATTEMPT,
      'user_alice',
    );

    expect(resolved?.personRule).toBeNull();
  });

  it('reads an input the agent left out from the task', async () => {
    const resolved = await resolvedTool(using().resolving('linear.comment'));
    expect(resolved.defaultFor('issue')).toBe('ENG-12');
  });

  it('tells one call from another by the inputs, where the tool names nothing else', async () => {
    const resolved = await resolvedTool(using().resolving('linear.comment'));

    expect(resolved.effectKey({ issue: 'ENG-12', body: 'Fixed.' })).toBeNull();
  });

  it('tells one call from another by what its idempotency names', async () => {
    const resolved = await resolvedTool(
      using(undefined, {
        file: LINEAR.replace(
          `    output: '\${{ capture.url }}'`,
          `    output: '\${{ capture.url }}'\n    idempotency: '\${{ inputs.issue + ":" + task.station }}'`,
        ),
      }).resolving('linear.comment'),
    );

    expect(resolved.effectKey({ issue: 'ENG-12', body: 'Fixed.' })).toBe(
      'ENG-12:Implementation',
    );
  });

  it('refuses a call before it is made where its idempotency has no answer', async () => {
    const resolved = await resolvedTool(
      using(undefined, {
        file: LINEAR.replace(
          `    output: '\${{ capture.url }}'`,
          `    output: '\${{ capture.url }}'\n    idempotency: '\${{ inputs.body.matches("${LINE_OF_WORDS}") ? "a" : "b" }}'`,
        ),
      }).resolving('linear.comment'),
    );

    expect(() =>
      resolved.effectKey({ issue: 'ENG-12', body: LONG_LINE }),
    ).toThrow('took too long');
  });

  it('says that a call was made where its answer has no answer in time', async () => {
    const { comment } = using(
      {
        ok: true,
        status: 200,
        response: { url: LONG_LINE },
        capture: {},
      },
      {
        file: LINEAR.replace(
          `    output: '\${{ capture.url }}'`,
          `    output: '\${{ response.url.matches("${LINE_OF_WORDS}") ? "a" : "b" }}'`,
        ),
      },
    );

    await expect(comment({ body: 'x' })).resolves.toEqual(
      expect.stringMatching(/^The call was made .* took too long/),
    );
  });

  it('says that a call was made where nobody knows whether it was accepted', async () => {
    const { comment } = using({
      ok: false,
      status: 200,
      response: {},
      capture: {},
      undecided: 'Whether it accepted the call is not known',
    });

    await expect(comment({ body: 'x' })).resolves.toEqual(
      'The call was made. Whether it accepted the call is not known. Look whether it took effect before you make it again.',
    );
  });

  it('says whether a failed call may have taken effect', async () => {
    const answered = using({
      ok: false,
      status: 400,
      response: { errors: [{ message: 'Entity not found' }] },
      capture: {},
    });
    const unanswered = using({
      ok: false,
      status: 502,
      response: 'Bad gateway',
      capture: {},
    });

    await expect(answered.comment({ body: 'x' })).rejects.toMatchObject({
      failure: { mayHaveTakenEffect: false },
    });
    await expect(unanswered.comment({ body: 'x' })).rejects.toMatchObject({
      failure: { mayHaveTakenEffect: true },
    });
  });

  it('says what error the service answered with', async () => {
    const { comment } = using({
      ok: false,
      status: 400,
      response: { errors: [{ message: 'Entity not found' }] },
      capture: {},
    });

    await expect(comment({ body: 'x' })).rejects.toMatchObject({
      failure: { blocked: false },
    });
    await expect(comment({ body: 'x' })).rejects.toThrow(
      /the integration answered 400: .*Entity not found/,
    );
  });

  it('resolves nothing the team’s configuration does not offer', async () => {
    const { resolving } = using();

    await expect(resolving('linear.close')).resolves.toBeNull();
    await expect(resolving('sentry.comment')).resolves.toBeNull();
  });

  it('hands back the whole answer, however long', async () => {
    const long = 'x'.repeat(9_000);
    const { comment } = using({
      ok: true,
      status: 200,
      response: { url: long },
      capture: { url: long },
    });

    const answered = await comment({ body: 'x' });

    expect(answered).toBe(long);
  });

  describe('a tool generated from an API spec', () => {
    const HASH = ContentHash.of('f'.repeat(64));

    const PETSTORE = `integration: petstore
name: Petstore
openapi:
  url: https://petstore3.swagger.io/api/v3/openapi.json
  auth:
    secrets: [secret.PETSTORE_KEY]
`;

    const LINEAR_GRAPHQL = `integration: linear
graphql:
  url: https://api.linear.app/graphql
`;

    const ADD_PET = SpecOperation.of({
      name: 'add-pet',
      upstream: 'addPet',
      description: 'Add a new pet to the store.',
      inputs: [
        {
          name: 'body',
          schema: InputSchema.of({
            type: 'object',
            required: ['name'],
            properties: { name: { type: 'string' } },
          }),
          required: true,
          description: null,
        },
      ],
      writes: true,
      call: {
        kind: 'http',
        method: 'POST',
        server: 'https://petstore3.swagger.io/api/v3',
        path: '/pet',
        params: [],
        body: { input: 'body', contentType: 'application/json' },
      },
    });

    const ISSUE = SpecOperation.of({
      name: 'issue',
      upstream: 'issue',
      description: 'Find one issue.',
      inputs: [
        {
          name: 'id',
          schema: InputSchema.ofType('string'),
          required: true,
          description: null,
        },
      ],
      writes: false,
      call: {
        kind: 'graphql',
        endpoint: 'https://api.linear.app/graphql',
        operation: 'query',
        field: 'issue',
        document: 'query issue($id: String!) { issue(id: $id) { id title } }',
        variables: ['id'],
      },
    });

    const generated = (
      text: string,
      operation: SpecOperation,
      answering: Response,
      hosts: WorkspaceOutboundScopePort = unscoped,
    ) => {
      const fetch = vi.fn(async () => answering);
      const secrets = injecting({
        PETSTORE_KEY: {
          host: 'petstore3.swagger.io',
          name: 'api_key',
          value: 'special-key',
        },
      });
      const integration = String(fieldOf(parseYaml(text), 'integration'));
      const tools = integrationToolCalls(
        partial<DefinedIntegrationsPort>({
          ofTeam: vi.fn(async () => [
            defined(text, {
              hash: HASH.value,
              tools: [`${integration}.${operation.name}`],
            }),
          ]),
        }),
        new CompiledIntegrationRuntime(
          new IntegrationReader(
            expressions,
            operationsContaining(
              SpecDocument.read({
                hash: HASH,
                kind: 'openapi',
                operations: [operation],
                skipped: [],
                readAt: new Date('2026-10-05T12:00:00.000Z'),
              }),
            ),
          ),
          new HttpOutbound(
            allowingOutbound(['petstore3.swagger.io', 'api.linear.app']),
            fetch,
          ),
          clientsFrom(),
          partial<OAuth2Exchange>({}),
          discoveringNothing(),
          callingNoServer(),
          unlimited,
          hosts,
          noNetwork,
          noFiles,
        ),
        callAuthFor(secrets.injection),
        inferringInto(),
        personRulesFrom(),
        NO_LINKS,
      );

      return {
        fetch,
        resolving: (tool: string) => tools.resolve(tool, task(), ATTEMPT, null),
      };
    };

    it('declares what the operation takes, needing approval because it writes', async () => {
      const resolved = await generated(
        PETSTORE,
        ADD_PET,
        new Response('{}'),
      ).resolving('petstore.add-pet');

      expect(resolved?.declared).toEqual({
        tool: 'petstore.add-pet',
        integrationName: 'Petstore',
        description: 'Add a new pet to the store.',
        inputs: [
          {
            name: 'body',
            schema: {
              type: 'object',
              properties: { name: { type: 'string' } },
              required: ['name'],
            },
            description: null,
            required: true,
            defaulted: false,
            stdin: false,
          },
        ],
        approval: { because: 'It changes data in Petstore.' },
        inferredOutput: null,
        readOnly: false,
      });
    });

    it('makes the call the operation describes, and injects the spec’s secrets', async () => {
      const { fetch, resolving } = generated(
        PETSTORE,
        ADD_PET,
        new Response(JSON.stringify({ id: 10, name: 'doggie' })),
      );
      const resolved = await resolvedTool(resolving('petstore.add-pet'));

      await expect(
        answerOf(resolved.call({ body: { name: 'doggie' } })),
      ).resolves.toEqual({
        id: 10,
        name: 'doggie',
      });
      expect(fetch).toHaveBeenCalledWith(
        'https://petstore3.swagger.io/api/v3/pet',
        expect.objectContaining({
          method: 'POST',
          body: '{"name":"doggie"}',
          redirect: 'manual',
          headers: expect.objectContaining({
            api_key: 'special-key',
            'content-type': 'application/json',
          }) as unknown,
        }),
      );
    });

    it('never calls a host the workspace does not allow, and says so', async () => {
      const { fetch, resolving } = generated(
        PETSTORE,
        ADD_PET,
        new Response('{}'),
        scopedTo('api.linear.app'),
      );
      const resolved = await resolvedTool(resolving('petstore.add-pet'));

      await expect(
        answerOf(resolved.call({ body: { name: 'doggie' } })),
      ).rejects.toThrow(
        "Outbound call to petstore3.swagger.io blocked. Host is not on the workspace's allowed list.",
      );
      expect(fetch).not.toHaveBeenCalled();
    });

    it('calls a host the workspace allows', async () => {
      const { fetch, resolving } = generated(
        PETSTORE,
        ADD_PET,
        new Response('{}'),
        scopedTo('*.swagger.io'),
      );
      const resolved = await resolvedTool(resolving('petstore.add-pet'));

      await answerOf(resolved.call({ body: { name: 'doggie' } }));

      expect(fetch).toHaveBeenCalledOnce();
    });

    it('answers with the field a GraphQL operation selects, and fails on an answer carrying errors', async () => {
      const answered = generated(
        LINEAR_GRAPHQL,
        ISSUE,
        new Response(
          JSON.stringify({ data: { issue: { id: 'i1', title: 'Broken' } } }),
        ),
      );
      const resolved = await resolvedTool(answered.resolving('linear.issue'));

      await expect(answerOf(resolved.call({ id: 'i1' }))).resolves.toEqual({
        id: 'i1',
        title: 'Broken',
      });

      const withErrors = generated(
        LINEAR_GRAPHQL,
        ISSUE,
        new Response(
          JSON.stringify({
            data: null,
            errors: [{ message: 'Entity not found' }],
          }),
        ),
      );
      const failing = await resolvedTool(withErrors.resolving('linear.issue'));

      await expect(answerOf(failing.call({ id: 'nope' }))).rejects.toThrow(
        /the integration answered 200: .*Entity not found/,
      );
    });

    it('resolves nothing the stored fetch does not offer', async () => {
      await expect(
        generated(PETSTORE, ADD_PET, new Response('{}')).resolving(
          'petstore.delete-pet',
        ),
      ).resolves.toBeNull();
    });
  });
});
