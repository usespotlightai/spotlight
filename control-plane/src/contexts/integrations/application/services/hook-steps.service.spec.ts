import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type { HookRequestsPort } from '@integrations/application/ports/hook-requests.port';
import type {
  HookEventInstance,
  ListeningHook,
  StepRequest,
  StepResult,
  WrittenStep,
} from '@integrations/application/ports/hook-runtime.port';
import type {
  CallAttempt,
  CallAuth,
  Credentials,
  IntegrationRuntimePort,
  ResolvedTool,
} from '@integrations/application/ports/integration-runtime.port';
import type { MeterOutcome } from '@integrations/application/ports/metered-calls.port';
import type { CallAuthResolver } from '@integrations/application/services/call-auth-resolver.service';
import type { HookCallbackTokens } from '@integrations/application/services/hook-callback-tokens.service';
import {
  clock,
  logger,
  NOW,
  runtimeOf,
  TASK,
} from '@integrations/application/services/hook-firings.fake-spec';
import { HookSteps } from '@integrations/application/services/hook-steps.service';
import { UnmeteredCalls } from '@integrations/application/services/unmetered-calls.service';
import { ActsAs } from '@integrations/domain/value-objects/acts-as.vo';
import { ApprovalNeeded } from '@integrations/domain/value-objects/approval-needed.vo';
import { HookDefinitionId } from '@integrations/domain/value-objects/hook-definition-id.vo';
import { usedTool } from '@integrations/domain/value-objects/hook-event-facts.fake-spec';
import { HookEvent } from '@integrations/domain/value-objects/hook-event.vo';
import { HookFailure } from '@integrations/domain/value-objects/hook-failure.vo';
import { HookFiringId } from '@integrations/domain/value-objects/hook-firing-id.vo';
import { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import { HookMatch } from '@integrations/domain/value-objects/hook-match.vo';
import { HookOccurrenceKey } from '@integrations/domain/value-objects/hook-occurrence-key.vo';
import { HookStepName } from '@integrations/domain/value-objects/hook-step-name.vo';
import { Hook } from '@integrations/domain/value-objects/hook.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { Integration } from '@integrations/domain/value-objects/integration.vo';
import { MeteredUsage } from '@integrations/domain/value-objects/metered-usage.vo';
import { ProvidedTool } from '@integrations/domain/value-objects/provided-tool.vo';
import { RunAttemptRef } from '@integrations/domain/value-objects/run-attempt-ref.vo';
import { ToolBacking } from '@integrations/domain/value-objects/tool-backing.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import { InMemoryEffects } from '@shared-kernel/application/ports/effects.fake-spec';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it, vi } from 'vitest';

const POST = ToolName.of('slack.post-message');

const EVENT = HookEvent.of('tool.used');

const HOOK: ListeningHook = {
  id: HookDefinitionId.of('hook_1'),
  key: HookKey.of('grafana-reads'),
  teamId: TeamId.of('team_1'),
  blocks: false,
  compiled: null,
  broken: null,
  written: Hook.of({
    when: null,
    key: HookKey.of('grafana-reads'),
    event: EVENT,
    match: HookMatch.anything(EVENT),
    steps: [
      { name: HookStepName.of('notify'), kind: 'call', tool: POST },
      {
        name: HookStepName.of('audit'),
        kind: 'request',
        url: new URL('https://audit.example.com/'),
        headers: [],
        fromNetwork: false,
        placement: RunnerPlacement.anywhere(),
      },
      {
        name: HookStepName.of('plain'),
        kind: 'request',
        url: null,
        headers: [],
        fromNetwork: false,
        placement: RunnerPlacement.anywhere(),
      },
    ],
    signing: 'hmac',
    failure: 'continue',
    timeoutSeconds: 2,
    briefs: false,
  }),
};

const INSTANCE: HookEventInstance = {
  on: 'tool.used',
  occurrence: HookOccurrenceKey.of('occurrence_1'),
  firing: HookFiringId.of('firing_1'),
  run: RunAttemptRef.of(RunId.of('run_1'), 2),
  at: NOW,
  event: usedTool('grafana.search'),
  task: TASK,
};

const CALL: WrittenStep = {
  kind: 'call',
  name: HookStepName.of('notify'),
  tool: POST,
  with: { channel: 'C1', text: 'Searched cpu' },
};

const AUDIT: WrittenStep = {
  kind: 'request',
  name: HookStepName.of('audit'),
  url: new URL('https://audit.example.com/'),
  headers: { 'x-team': 'core' },
  body: '{}',
  fromNetwork: false,
  placement: RunnerPlacement.anywhere(),
  signing: { kind: 'hmac' },
};

const answered = (name: HookStepName): StepResult => ({
  outcome: { name, status: 'done', output: null },
  denyReason: null,
  trace: null,
});

const resolvedTool = (
  attempt: () => Promise<CallAttempt>,
  {
    approval = null,
    actsAs = ActsAs.team(),
    readOnly = false,
  }: {
    approval?: { because: string } | null;
    actsAs?: ActsAs;
    readOnly?: boolean;
  } = {},
): ResolvedTool =>
  partial<ResolvedTool>({
    integration: Integration.of({
      key: IntegrationKey.of('slack'),
      apiSpecs: ['mcp'],
      connectsOver: actsAs.byRequester ? 'oauth2' : null,
      actsAs,
    }),
    provided: ProvidedTool.of({
      readOnly,
      integration: IntegrationKey.of('slack'),
      name: 'post-message',
      description: 'Post',
      inputs: ['channel', 'text'].map((name) => ({
        name,
        schema: InputSchema.ofType('string'),
        description: null,
        required: true,
        defaulted: false,
        stdin: false,
      })),
      backing: ToolBacking.action('post'),
      approval: approval ? ApprovalNeeded.of(approval, 'post-message') : null,
    }),
    injectedSecrets: [],
    defaultFor: () => undefined,
    attempt: vi.fn(attempt),
  });

const TIMED_OUT: CallAttempt = {
  kind: 'timed-out',
  late: Promise.resolve(null),
};

const setUp = (
  written: WrittenStep | null,
  resolved: ResolvedTool | null = null,
  effects = new InMemoryEffects(),
) => {
  const runtime = runtimeOf([HOOK]);
  if (written) {
    runtime.written.mockImplementation(() => written);
  }
  const requests = {
    sent: vi.fn(async (request: { step: HookStepName }) =>
      answered(request.step),
    ),
    resumed: vi.fn(
      async (request: { step: HookStepName }): Promise<StepResult | null> =>
        answered(request.step),
    ),
    unanswered: vi.fn((request: { step: HookStepName }): StepResult => ({
      outcome: {
        name: request.step,
        status: 'failed',
        code: 'unreachable',
        reason: 'no host of the workspace answered in time',
        output: null,
      },
      denyReason: null,
      trace: null,
    })),
    notSent: vi.fn(
      (request: { step: HookStepName }, failure: HookFailure): StepResult => ({
        outcome: {
          name: request.step,
          status: 'failed',
          code: failure.code,
          reason: failure.reason,
          output: null,
        },
        denyReason: null,
        trace: null,
      }),
    ),
  } satisfies HookRequestsPort;
  const tool = vi.fn(async () => resolved);
  const lookupTool = vi.fn(async () => resolved);
  const issued = vi.fn(async () => 'callback_token');
  const callAuth = vi.fn(async () =>
    partial<CallAuth>({
      connection: null,
      credentials: partial<Credentials>({}),
    }),
  );
  const record = vi.fn(async () => {});
  const metered = vi.fn(async (): Promise<MeterOutcome> => 'journalled');
  const count = vi.fn();
  const measure = vi.fn();

  return {
    runtime,
    requests,
    tool,
    lookupTool,
    issued,
    callAuth,
    record,
    metered,
    count,
    measure,
    steps: new HookSteps(
      runtime,
      requests,
      partial<DefinedIntegrationsPort>({
        ofTeam: vi.fn(async () => []),
      }),
      partial<IntegrationRuntimePort>({ tool, lookupTool }),
      partial<CallAuthResolver>({ of: callAuth }),
      partial<HookCallbackTokens>({ issued }),
      { record },
      { record: metered },
      new UnmeteredCalls(partial<TelemetryPort>({ count, measure }), logger()),
      clock,
      logger(),
      effects,
    ),
    effects,
  };
};

const request = (
  step: string,
  overrides: Partial<StepRequest> = {},
): StepRequest => ({
  hook: HOOK,
  step: HookStepName.of(step),
  instance: INSTANCE,
  earlier: [],
  resuming: null,
  deadline: new Date(NOW.getTime() + 2_000),
  waitMode: 'wait',
  ...overrides,
});

describe('HookSteps', () => {
  describe('judging whether a replay may run a hook', () => {
    const STARTING = HookEvent.of('run.starting');
    const starting: ListeningHook = {
      ...HOOK,
      written: Hook.of({
        when: null,
        key: HookKey.of('grafana-reads'),
        event: STARTING,
        match: HookMatch.anything(STARTING),
        steps: [{ name: HookStepName.of('notify'), kind: 'call', tool: POST }],
        signing: 'hmac',
        failure: 'continue',
        timeoutSeconds: 2,
        briefs: false,
      }),
    };

    it('resolves its tools by the task’s team, as a replay check does', async () => {
      const { steps, lookupTool } = setUp(
        CALL,
        resolvedTool(async () => TIMED_OUT),
      );

      await expect(steps.replayDenial(starting, TASK)).resolves.toBe(
        'Step notify calls slack.post-message, which is not read-only.',
      );
      expect(lookupTool).toHaveBeenCalledWith([], POST, TASK.teamId);
    });
  });

  describe('before a step starts', () => {
    it('fails a step of a hook that no longer reads as it was written', async () => {
      const { steps, runtime } = setUp(CALL);

      await expect(
        steps.take(
          request('notify', {
            hook: { ...HOOK, broken: 'gone', written: null },
          }),
        ),
      ).resolves.toMatchObject({
        outcome: {
          status: 'failed',
          code: 'broken',
          reason: 'belongs to a hook that no longer reads as it was written',
        },
      });
      expect(runtime.written).not.toHaveBeenCalled();
    });

    it('fails a step the hook no longer has', async () => {
      const { steps } = setUp(CALL);

      await expect(steps.take(request('gone'))).resolves.toMatchObject({
        outcome: {
          status: 'failed',
          code: 'broken',
          reason: 'is no longer a step of the hook',
        },
      });
    });

    it('does not start a step past the hook’s deadline', async () => {
      const { steps, requests } = setUp(AUDIT);

      await expect(
        steps.take(request('audit', { deadline: new Date(NOW.getTime() - 1) })),
      ).resolves.toMatchObject({
        outcome: {
          status: 'failed',
          code: 'timeout',
          reason: "did not start within the hook's 2 seconds",
        },
      });
      expect(requests.sent).not.toHaveBeenCalled();
    });

    it('fails a step it cannot write out', async () => {
      const { steps } = setUp({
        kind: 'unwritable',
        name: HookStepName.of('audit'),
        failure: HookFailure.unwritable('no such key: missing'),
      });

      await expect(steps.take(request('audit'))).resolves.toMatchObject({
        outcome: {
          status: 'failed',
          code: 'unwritable',
          reason: 'could not be written: no such key: missing',
        },
        trace: {
          hook: 'grafana-reads',
          step: 'audit',
          kind: 'request',
          target: 'https://audit.example.com/',
          response: 'could not be written: no such key: missing',
          failed: true,
        },
      });
    });
  });

  it('hides the password of an address in the trace of a step it cannot write out', async () => {
    const { steps } = setUp({
      kind: 'unwritable',
      name: HookStepName.of('audit'),
      failure: HookFailure.unwritable('no such key: missing'),
    });
    const written = Hook.of({
      when: null,
      key: HOOK.key,
      event: EVENT,
      match: HookMatch.anything(EVENT),
      steps: [
        {
          name: HookStepName.of('audit'),
          kind: 'request',
          url: new URL('https://user:pa55word@audit.internal/x'),
          headers: [],
          fromNetwork: true,
          placement: RunnerPlacement.anywhere(),
        },
      ],
      signing: 'hmac',
      failure: 'continue',
      timeoutSeconds: 10,
      briefs: false,
    });

    const { trace } = await steps.take({
      ...request('audit'),
      hook: { ...HOOK, written },
    });

    expect(trace?.target).toBe('https://audit.internal/x');
    expect(JSON.stringify(trace)).not.toContain('pa55word');
  });

  describe('calling a tool once in a firing', () => {
    const OUTPUT = { ok: true, ts: '1700.2' };
    const answering = () =>
      resolvedTool(async () => ({
        kind: 'answered',
        output: OUTPUT,
        usage: null,
      }));

    it('answers a step taken again with what its call answered, and calls nothing', async () => {
      const effects = new InMemoryEffects();
      await setUp(CALL, answering(), effects).steps.take(request('notify'));
      const again = answering();

      const stepResult = await setUp(CALL, again, effects).steps.take(
        request('notify'),
      );

      expect(again.attempt).not.toHaveBeenCalled();
      expect(stepResult.outcome).toEqual({
        name: HookStepName.of('notify'),
        status: 'done',
        output: OUTPUT,
      });
    });

    it('does not call again after a call that timed out, and says it may already have taken effect', async () => {
      const effects = new InMemoryEffects();
      await setUp(
        CALL,
        resolvedTool(async () => TIMED_OUT),
        effects,
      ).steps.take(request('notify'));
      const again = answering();

      const stepResult = await setUp(CALL, again, effects).steps.take(
        request('notify'),
      );

      expect(again.attempt).not.toHaveBeenCalled();
      expect(stepResult.outcome).toMatchObject({
        status: 'failed',
        code: 'tool-failed',
        reason: expect.stringContaining(
          'may already have taken effect',
        ) as unknown,
      });
    });

    it('calls again after the service refused the call', async () => {
      const effects = new InMemoryEffects();
      await setUp(
        CALL,
        resolvedTool(async () => ({
          kind: 'failed',
          fact: {
            kind: 'upstream',
            status: 422,
            transient: false,
            reason: 'invalid_blocks',
          },
          usage: null,
        })),
        effects,
      ).steps.take(request('notify'));
      const again = answering();

      await setUp(CALL, again, effects).steps.take(request('notify'));

      expect(again.attempt).toHaveBeenCalledTimes(1);
    });

    it('calls a read-only tool each time', async () => {
      const effects = new InMemoryEffects();
      const reading = () =>
        resolvedTool(
          async () => ({ kind: 'answered', output: OUTPUT, usage: null }),
          { readOnly: true },
        );
      await setUp(CALL, reading(), effects).steps.take(request('notify'));
      const again = reading();

      await setUp(CALL, again, effects).steps.take(request('notify'));

      expect(again.attempt).toHaveBeenCalledTimes(1);
      expect(effects.rows.size).toBe(0);
    });

    it('calls each time where no firing holds the step', async () => {
      const effects = new InMemoryEffects();
      const unfired = { ...INSTANCE, firing: null };
      await setUp(CALL, answering(), effects).steps.take(
        request('notify', { instance: unfired }),
      );
      const again = answering();

      await setUp(CALL, again, effects).steps.take(
        request('notify', { instance: unfired }),
      );

      expect(again.attempt).toHaveBeenCalledTimes(1);
      expect(effects.rows.size).toBe(0);
    });
  });

  describe('calling a tool', () => {
    it('calls the tool with the inputs its step writes, tracing what went and came back', async () => {
      const resolved = resolvedTool(async () => ({
        kind: 'answered',
        output: { ok: true },
        usage: null,
      }));
      const { steps, callAuth } = setUp(CALL, resolved);

      const stepResult = await steps.take(request('notify'));

      expect(resolved.attempt).toHaveBeenCalledWith(
        { channel: 'C1', text: 'Searched cpu' },
        { connection: null, credentials: {} },
        2_000,
      );
      expect(callAuth).toHaveBeenCalledWith(
        TeamId.of('team_1'),
        resolved.integration,
      );
      expect(stepResult.outcome).toEqual({
        name: HookStepName.of('notify'),
        status: 'done',
        output: { ok: true },
      });
      expect(stepResult.trace).toMatchObject({
        hook: 'grafana-reads',
        kind: 'call',
        target: 'slack.post-message',
        request: { channel: 'C1', text: 'Searched cpu' },
        response: { ok: true },
        failed: false,
      });
    });

    it('records what the tool reports its model used against the run the hook fired in', async () => {
      const usage = MeteredUsage.reported({
        model: 'clairic-1',
        inputTokens: 900,
        outputTokens: 20,
        cost: 0.0009,
        currency: 'USD',
        unread: [],
      });
      const { steps, metered } = setUp(
        CALL,
        resolvedTool(async () => ({
          kind: 'answered',
          output: { ok: true },
          usage,
        })),
      );

      await steps.take(request('notify'));

      expect(metered).toHaveBeenCalledWith(INSTANCE.run, {
        tool: POST,
        integration: IntegrationKey.of('slack'),
        hook: HookKey.of('grafana-reads'),
        usage,
        at: NOW,
      });
    });

    it('says on the trace that a call made after the run’s usage was recorded is not in its spend', async () => {
      const { steps, metered } = setUp(
        CALL,
        resolvedTool(async () => ({
          kind: 'answered',
          output: { ok: true },
          usage: MeteredUsage.reported({
            model: 'clairic-1',
            inputTokens: 900,
            outputTokens: 20,
            cost: 0.0009,
            currency: 'USD',
            unread: [],
          }),
        })),
      );
      metered.mockResolvedValueOnce('after-usage');

      await expect(steps.take(request('notify'))).resolves.toMatchObject({
        trace: {
          note: 'Its model cost is not in the run’s spend. The run’s usage was recorded before this step.',
        },
      });
    });

    it('records what a failed call used when its response said so', async () => {
      const usage = MeteredUsage.reported({
        model: 'clairic-1',
        inputTokens: 900,
        outputTokens: 0,
        cost: null,
        currency: null,
        unread: [],
      });
      const { steps, metered } = setUp(
        CALL,
        resolvedTool(async () => ({
          kind: 'failed',
          fact: {
            kind: 'upstream',
            status: 500,
            transient: true,
            reason: 'the model is down',
          },
          usage,
        })),
      );

      await steps.take(request('notify'));

      expect(metered).toHaveBeenCalledWith(
        INSTANCE.run,
        expect.objectContaining({ usage }),
      );
    });

    it('records what a call that timed out used once its answer arrives', async () => {
      const usage = MeteredUsage.reported({
        model: 'clairic-1',
        inputTokens: 900,
        outputTokens: 20,
        cost: 0.0009,
        currency: 'USD',
        unread: [],
      });
      let answer: (usage: MeteredUsage | null) => void = () => {};
      const late = new Promise<MeteredUsage | null>((resolve) => {
        answer = resolve;
      });
      const { steps, metered } = setUp(
        CALL,
        resolvedTool(async () => ({ kind: 'timed-out', late })),
      );

      await expect(steps.take(request('notify'))).resolves.toMatchObject({
        outcome: { status: 'failed', code: 'timeout' },
      });
      expect(metered).not.toHaveBeenCalled();

      answer(usage);
      await vi.waitFor(() =>
        expect(metered).toHaveBeenCalledWith(
          INSTANCE.run,
          expect.objectContaining({ tool: POST, usage }),
        ),
      );
    });

    it('measures, but records on no run, the model use of a hook that fired outside a run', async () => {
      const { steps, metered, count, measure } = setUp(
        CALL,
        resolvedTool(async () => ({
          kind: 'answered',
          output: { ok: true },
          usage: MeteredUsage.reported({
            model: null,
            inputTokens: 900,
            outputTokens: null,
            cost: null,
            currency: null,
            unread: [],
          }),
        })),
      );

      await steps.take(
        request('notify', { instance: { ...INSTANCE, run: null } }),
      );

      const attributes = {
        'spotlight.integration': 'slack',
        'spotlight.tool': POST.value,
        'spotlight.unmetered_call.caller': 'hook',
        'spotlight.unmetered_call.reason': 'no-run',
        'spotlight.unmetered_call.priced': 'no',
      };
      expect(metered).not.toHaveBeenCalled();
      expect(count).toHaveBeenCalledWith(
        'spotlight.unmetered_calls',
        attributes,
      );
      expect(measure).toHaveBeenCalledWith(
        'spotlight.unmetered_call.tokens',
        900,
        { ...attributes, 'spotlight.unmetered_call.direction': 'input' },
      );
    });

    it('measures the model use of a call made after the run’s usage was recorded', async () => {
      const { steps, metered, count } = setUp(
        CALL,
        resolvedTool(async () => ({
          kind: 'answered',
          output: { ok: true },
          usage: MeteredUsage.reported({
            model: 'clairic-1',
            inputTokens: 900,
            outputTokens: 20,
            cost: 0.0009,
            currency: 'USD',
            unread: [],
          }),
        })),
      );
      metered.mockResolvedValueOnce('after-usage');

      await steps.take(request('notify'));

      expect(count).toHaveBeenCalledWith(
        'spotlight.unmetered_calls',
        expect.objectContaining({
          'spotlight.unmetered_call.reason': 'after-usage',
          'spotlight.unmetered_call.priced': 'yes',
        }),
      );
    });

    it('fails a call that outlasts the hook', async () => {
      const { steps } = setUp(
        CALL,
        resolvedTool(async () => TIMED_OUT),
      );

      await expect(steps.take(request('notify'))).resolves.toMatchObject({
        outcome: {
          status: 'failed',
          code: 'timeout',
          reason: "took longer than the hook's 2 seconds",
        },
        trace: { failed: true },
      });
    });

    it.each<[CallAttempt, string]>([
      [
        {
          kind: 'failed',
          usage: null,
          fact: {
            kind: 'upstream',
            status: 503,
            transient: true,
            reason: 'down',
          },
        },
        'server-error',
      ],
      [
        {
          kind: 'failed',
          usage: null,
          fact: {
            kind: 'upstream',
            status: 404,
            transient: true,
            reason: 'gone',
          },
        },
        'rejected',
      ],
      [
        {
          kind: 'failed',
          usage: null,
          fact: { kind: 'unknown', reason: 'channel_not_found' },
        },
        'tool-failed',
      ],
      [
        {
          kind: 'failed',
          fact: { kind: 'blocked', reason: 'blocked' },
          usage: null,
        },
        'not-allowed',
      ],
    ])('reads a failed call %j as %s', async (attempt, code) => {
      const { steps } = setUp(
        CALL,
        resolvedTool(async () => attempt),
      );

      await expect(steps.take(request('notify'))).resolves.toMatchObject({
        outcome: { status: 'failed', code },
      });
    });

    it('does not call a tool that asks a person first', async () => {
      const resolved = resolvedTool(async () => TIMED_OUT, {
        approval: { because: 'It posts publicly' },
      });
      const { steps } = setUp(CALL, resolved);

      await expect(steps.take(request('notify'))).resolves.toMatchObject({
        outcome: {
          status: 'failed',
          code: 'not-allowed',
          reason: expect.stringMatching(/approval/) as unknown,
        },
      });
      expect(resolved.attempt).not.toHaveBeenCalled();
    });

    it('does not call a tool that acts as the person who started a task', async () => {
      const resolved = resolvedTool(async () => TIMED_OUT, {
        actsAs: ActsAs.requester(),
      });
      const { steps, callAuth } = setUp(CALL, resolved);

      await expect(steps.take(request('notify'))).resolves.toMatchObject({
        outcome: {
          status: 'failed',
          code: 'not-allowed',
          reason: expect.stringMatching(/A hook acts as nobody/) as unknown,
        },
      });
      expect(resolved.attempt).not.toHaveBeenCalled();
      expect(callAuth).not.toHaveBeenCalled();
    });

    it('fails a tool the team no longer offers, saying so', async () => {
      const { steps } = setUp(CALL, null);

      await expect(steps.take(request('notify'))).resolves.toMatchObject({
        outcome: {
          status: 'failed',
          code: 'not-allowed',
          reason:
            'names slack.post-message, which no integration of the team offers',
        },
      });
    });

    it('cannot write inputs the tool does not take', async () => {
      const resolved = resolvedTool(async () => TIMED_OUT);
      const { steps } = setUp({ ...CALL, with: { channel: 'C1' } }, resolved);

      await expect(steps.take(request('notify'))).resolves.toMatchObject({
        outcome: {
          status: 'failed',
          code: 'unwritable',
          reason:
            'could not be written: slack.post-message needs its text input',
        },
      });
      expect(resolved.attempt).not.toHaveBeenCalled();
    });
  });

  describe('making a request', () => {
    it('sends what the step writes, with a callback token issued for the task and firing', async () => {
      const { steps, requests, issued } = setUp(AUDIT);

      await steps.take(request('audit'));

      expect(issued).toHaveBeenCalledWith({
        workspaceId: TASK.workspaceId,
        taskId: TASK.taskId,
        hook: HOOK.key,
        firing: HookFiringId.of('firing_1'),
      });
      expect(requests.sent).toHaveBeenCalledWith(
        expect.objectContaining({
          step: HookStepName.of('audit'),
          url: 'https://audit.example.com/',
          headers: { 'x-team': 'core' },
          signing: { kind: 'hmac' },
          waitMode: 'wait',
        }),
        'callback_token',
        NOW,
      );
    });

    it('never sends a request in the clear from Spotlight once its url is written out', async () => {
      const { steps, requests, issued } = setUp({
        ...AUDIT,
        name: HookStepName.of('plain'),
        url: new URL('http://audit.example.com/grafana.search'),
      });

      await expect(steps.take(request('plain'))).resolves.toMatchObject({
        outcome: {
          status: 'failed',
          code: 'not-allowed',
          reason: 'sends to http://audit.example.com, which is not https',
        },
      });
      expect(requests.sent).not.toHaveBeenCalled();
      expect(issued).not.toHaveBeenCalled();
    });

    it('resumes a request it was waiting on, issuing no new token', async () => {
      const waiting = {
        name: HookStepName.of('audit'),
        status: 'waiting' as const,
        call: 'call_1',
        until: new Date(NOW.getTime() + 60_000),
      };
      const { steps, requests, issued } = setUp(AUDIT);

      await steps.take(request('audit', { resuming: waiting }));

      expect(requests.resumed).toHaveBeenCalledWith(
        expect.objectContaining({ step: HookStepName.of('audit') }),
        waiting,
        NOW,
      );
      expect(requests.sent).not.toHaveBeenCalled();
      expect(issued).not.toHaveBeenCalled();
    });

    it.each<[string, WrittenStep]>([
      [
        'cannot write it any more',
        {
          kind: 'unwritable',
          name: HookStepName.of('audit'),
          failure: HookFailure.unwritable('No such key: notify'),
        },
      ],
      [
        'calls a tool there now',
        {
          kind: 'call',
          name: HookStepName.of('audit'),
          tool: POST,
          with: {},
        },
      ],
    ])(
      'takes the answer to a request on its way when the hook %s',
      async (_what, written) => {
        const waiting = {
          name: HookStepName.of('audit'),
          status: 'waiting' as const,
          call: 'call_1',
          until: new Date(NOW.getTime() + 60_000),
        };
        const { steps, requests, tool } = setUp(written);

        const result = await steps.take(
          request('audit', { resuming: waiting }),
        );

        expect(result.outcome.status).toBe('done');
        expect(requests.resumed).toHaveBeenCalledWith(
          expect.objectContaining({ url: null, body: null }),
          waiting,
          NOW,
        );
        expect(requests.sent).not.toHaveBeenCalled();
        expect(tool).not.toHaveBeenCalled();
      },
    );

    it('resumes a step past the deadline it started within', async () => {
      const waiting = {
        name: HookStepName.of('audit'),
        status: 'waiting' as const,
        call: 'call_1',
        until: new Date(NOW.getTime() + 60_000),
      };
      const { steps, requests } = setUp(AUDIT);

      await steps.take(
        request('audit', {
          resuming: waiting,
          deadline: new Date(NOW.getTime() - 1),
        }),
      );

      expect(requests.resumed).toHaveBeenCalled();
    });

    it('keeps waiting on a call no host has answered yet, until its time is up', async () => {
      const waiting = {
        name: HookStepName.of('audit'),
        status: 'waiting' as const,
        call: 'call_1',
        until: new Date(NOW.getTime() + 60_000),
      };
      const { steps, requests } = setUp(AUDIT);
      requests.resumed.mockResolvedValue(null);

      const result = await steps.take(request('audit', { resuming: waiting }));

      expect(result.outcome).toEqual(waiting);
      expect(requests.unanswered).not.toHaveBeenCalled();
    });

    it('gives up on a call no host answered by the time it waited until', async () => {
      const waiting = {
        name: HookStepName.of('audit'),
        status: 'waiting' as const,
        call: 'call_1',
        until: NOW,
      };
      const { steps, requests } = setUp(AUDIT);
      requests.resumed.mockResolvedValue(null);

      const result = await steps.take(request('audit', { resuming: waiting }));

      expect(result.outcome).toMatchObject({
        status: 'failed',
        code: 'unreachable',
      });
      expect(requests.unanswered).toHaveBeenCalledWith(
        expect.objectContaining({ step: HookStepName.of('audit') }),
        NOW,
      );
    });
  });

  describe('tracing', () => {
    it('records a step’s call on the run of the task', async () => {
      const { steps, record } = setUp(AUDIT);
      const trace = {
        hook: 'grafana-reads',
        step: 'audit',
        kind: 'request' as const,
        target: 'https://audit.example.com/',
        request: {},
        response: null,
        status: 200,
        failed: false,
        startedAt: NOW,
        ms: 3,
        note: null,
      };

      await steps.traced(INSTANCE, {
        ...answered(HookStepName.of('audit')),
        trace,
      });

      expect(record).toHaveBeenCalledWith(
        RunAttemptRef.of(RunId.of('run_1'), 2),
        trace,
      );
    });

    it('records nothing for a task with no run, and survives a trace it cannot record', async () => {
      const { steps, record } = setUp(AUDIT);
      const trace = {
        hook: 'k',
        step: 'audit',
        kind: 'request' as const,
        target: 'x',
        request: {},
        response: null,
        status: 200,
        failed: false,
        startedAt: NOW,
        ms: 1,
        note: null,
      };

      await steps.traced(
        { ...INSTANCE, task: { ...TASK, runId: null }, run: null },
        { ...answered(HookStepName.of('audit')), trace },
      );
      expect(record).not.toHaveBeenCalled();

      record.mockRejectedValueOnce(new Error('db went away'));
      await expect(
        steps.traced(INSTANCE, {
          ...answered(HookStepName.of('audit')),
          trace,
        }),
      ).resolves.toBeUndefined();
    });
  });
});
