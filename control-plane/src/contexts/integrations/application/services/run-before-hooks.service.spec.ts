import type {
  HookCondition,
  HookRuntimePort,
  ListeningHook,
  StepRequest,
  StepResult,
} from '@integrations/application/ports/hook-runtime.port';
import {
  brokenHook,
  clock,
  done,
  failed,
  hookNamed,
  logger,
  NOW,
  runtimeOf,
  stepsOf,
  TASK,
  USING,
} from '@integrations/application/services/hook-firings.fake-spec';
import { RunBeforeHooks } from '@integrations/application/services/run-before-hooks.service';
import { HookBrief } from '@integrations/domain/value-objects/hook-brief.vo';
import { HookDecision } from '@integrations/domain/value-objects/hook-decision.vo';
import { runStarting } from '@integrations/domain/value-objects/hook-event-facts.fake-spec';
import { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import { HookOccurrenceKey } from '@integrations/domain/value-objects/hook-occurrence-key.vo';
import { RunAttemptRef } from '@integrations/domain/value-objects/run-attempt-ref.vo';
import { SkippedHook } from '@integrations/domain/value-objects/skipped-hook.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it, vi } from 'vitest';

const ALLOWED = HookDecision.allowed();
// A hook that continues on failure had no say, so nobody keeps the answer.
const ALLOWED_AFTER_FAILURE = ALLOWED.withFailure();

const setUp = (
  hooks: ListeningHook[],
  step: (request: StepRequest) => StepResult,
  condition: () => HookCondition = () => 'holds',
  briefed: HookRuntimePort['briefed'] = () => null,
  replayDenial: (hook: ListeningHook) => string | null = () => null,
) => {
  const runtime = runtimeOf(hooks, condition, briefed);
  const calls = { record: vi.fn(async () => {}) };
  const steps = stepsOf(step, calls, replayDenial);
  let ids = 0;

  return {
    runtime,
    calls,
    take: steps.take,
    before: new RunBeforeHooks(
      runtime,
      steps.steps,
      { generate: () => `id_${++ids}` },
      clock,
      logger(),
      {
        currentOf: async (runId: RunId) => RunAttemptRef.of(runId, 2),
      },
    ),
  };
};

const traceOf = (name: string) =>
  done(name).trace ?? expect.unreachable('it leaves no trace');

describe('RunBeforeHooks', () => {
  it('allows the event when every step succeeds, tracing each call', async () => {
    const { before, calls } = setUp([hookNamed('audit', ['tell'])], (request) =>
      done(request.step),
    );

    await expect(before.decide(TASK, USING)).resolves.toEqual(ALLOWED);
    expect(calls.record).toHaveBeenCalledWith(
      RunAttemptRef.of(RunId.of('run_1'), 2),
      expect.objectContaining({ step: 'tell' }),
    );
  });

  it('denies when an endpoint says so', async () => {
    const { before } = setUp([hookNamed('dba', ['check'])], () => ({
      ...done('check'),
      denyReason: 'the migration drops a column in use',
    }));

    await expect(before.decide(TASK, USING)).resolves.toEqual(
      HookDecision.denied(
        'Hook dba denied the event. Reason: the migration drops a column in use',
      ),
    );
  });

  it('denies plainly when a blocking hook cannot reach its endpoint', async () => {
    const { before } = setUp(
      [hookNamed('dba', ['check'], { blocks: true })],
      () =>
        failed('check', 'could not reach https://dba.example.com: timed out'),
    );

    await expect(before.decide(TASK, USING)).resolves.toEqual(
      HookDecision.denied(
        'Hook dba failed at step check and blocks on failure. Reason: could not reach https://dba.example.com: timed out',
      ).withFailure(),
    );
  });

  it('treats a step that throws as failed, blocking only when the hook blocks', async () => {
    const throwing = () => {
      throw new Error('the callback token could not be issued');
    };
    const blocking = setUp(
      [hookNamed('dba', ['check'], { blocks: true })],
      throwing,
    );
    const continuing = setUp([hookNamed('audit', ['check'])], throwing);

    await expect(blocking.before.decide(TASK, USING)).resolves.toEqual(
      HookDecision.denied(
        'Hook dba failed at step check and blocks on failure. Reason: the callback token could not be issued',
      ).withFailure(),
    );
    await expect(continuing.before.decide(TASK, USING)).resolves.toEqual(
      ALLOWED_AFTER_FAILURE,
    );
  });

  it('shares one minute across every hook before an event when no deadline is given', async () => {
    const deadlines: Date[] = [];
    const { before } = setUp(
      [hookNamed('slow', ['tell'], { timeoutSeconds: 30 })],
      (request) => {
        deadlines.push(request.deadline);
        return done('tell');
      },
    );

    await before.decide(TASK, USING);

    expect(deadlines).toEqual([new Date(NOW.getTime() + 30_000)]);
  });

  it('denies when a blocking hook no longer reads as it was written, and skips one that continues', async () => {
    const blocking = setUp([brokenHook('dba', true)], () => done('check'));
    const continuing = setUp([brokenHook('dba', false)], () => done('check'));

    await expect(blocking.before.decide(TASK, USING)).resolves.toEqual(
      HookDecision.denied(
        'Hook dba is broken and blocks on failure. Reason: when No such key: gone',
      ).withFailure(),
    );
    await expect(continuing.before.decide(TASK, USING)).resolves.toEqual(
      ALLOWED_AFTER_FAILURE,
    );
    expect(continuing.take).not.toHaveBeenCalled();
  });

  it('keeps every hook within the deadline it is given', async () => {
    const deadlines: Date[] = [];
    const { before } = setUp(
      [hookNamed('audit', ['tell'], { on: 'run.starting' })],
      (request) => {
        deadlines.push(request.deadline);
        return done('tell');
      },
    );
    const until = new Date(NOW.getTime() + 3_000);

    await before.decide(TASK, runStarting(), until);

    expect(deadlines).toEqual([until]);
  });

  it('lets the event go on when a hook that continues fails, and stops its later steps', async () => {
    const { before, take } = setUp(
      [hookNamed('audit', ['first', 'second'])],
      () => failed('first'),
    );

    await expect(before.decide(TASK, USING)).resolves.toEqual(
      ALLOWED_AFTER_FAILURE,
    );
    expect(take).toHaveBeenCalledTimes(1);
  });

  it('skips hooks whose when does not hold', async () => {
    const { before, take } = setUp(
      [hookNamed('audit', ['tell'])],
      () => done('tell'),
      () => 'does-not-hold',
    );

    await before.decide(TASK, USING);

    expect(take).not.toHaveBeenCalled();
  });

  it.each([
    [
      'failed' as const,
      'The condition could not be evaluated, so the hook was asked. If an input can be missing, check for it first, as in has(event.inputs.sql).',
    ],
    [
      'neither' as const,
      'The condition gave neither true nor false, so the hook was asked. Compare the value, as in event.inputs.force == true.',
    ],
  ])(
    'asks a hook that blocks where its condition %s, and says why',
    async (condition, note) => {
      const blocking = setUp(
        [hookNamed('dba', ['check'], { blocks: true })],
        () => ({ ...done('check'), denyReason: 'no' }),
        () => condition,
      );
      const continuing = setUp(
        [hookNamed('audit', ['check'])],
        () => done('check'),
        () => condition,
      );

      await expect(blocking.before.decide(TASK, USING)).resolves.toEqual(
        HookDecision.denied('Hook dba denied the event. Reason: no'),
      );
      expect(blocking.calls.record).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ note }),
      );
      await expect(continuing.before.decide(TASK, USING)).resolves.toEqual(
        ALLOWED,
      );
      expect(continuing.take).not.toHaveBeenCalled();
    },
  );

  it('adds why it asked to what the trace says already, and to the denial of a step that failed', async () => {
    const { before, calls } = setUp(
      [hookNamed('dba', ['check'], { blocks: true })],
      () => ({
        ...failed('check'),
        trace: { ...traceOf('check'), note: 'Its answer was cut.' },
      }),
      () => 'neither',
    );

    const { denyReason } = await before.decide(TASK, USING);

    expect(denyReason).toMatch(
      /^Hook dba failed at step check .* Reason: was answered 503\. The condition gave neither true nor false/,
    );
    expect(calls.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        note: expect.stringMatching(
          /^The condition gave neither .* Its answer was cut\.$/,
        ) as unknown,
      }),
    );
  });

  it('hands later steps the outputs of earlier ones', async () => {
    const seen: number[] = [];
    const { before } = setUp([hookNamed('audit', ['a', 'b'])], (request) => {
      seen.push(request.earlier.length);
      return done(request.step, 'out');
    });

    await before.decide(TASK, USING);

    expect(seen).toEqual([0, 1]);
  });

  it('runs each step in wait mode, for an occurrence of its own', async () => {
    const requests: StepRequest[] = [];
    const { before } = setUp([hookNamed('audit', ['a'])], (request) => {
      requests.push(request);
      return done('a');
    });

    await before.decide(TASK, USING);

    expect(requests[0]).toMatchObject({
      waitMode: 'wait',
      resuming: null,
      instance: {
        occurrence: HookOccurrenceKey.of('id_1'),
        firing: null,
        event: USING,
      },
    });
  });

  describe('adding to the briefing of a run that is starting', () => {
    const FAILING_TEST = hookNamed('failing-test', ['extract', 'locate'], {
      on: 'run.starting',
      briefs: true,
    });
    const added = (text: string) =>
      HookDecision.allowed([
        HookBrief.from(HookKey.of('failing-test'), text) ??
          expect.unreachable(),
      ]);

    it('adds the text the hook wrote once its steps ran', async () => {
      const { before, runtime } = setUp(
        [FAILING_TEST],
        (request) => done(request.step, { test: 'api.spec.ts' }),
        () => 'holds',
        () => ({ kind: 'text', text: 'The failing test is api.spec.ts' }),
      );

      await expect(before.decide(TASK, runStarting())).resolves.toEqual(
        added('The failing test is api.spec.ts'),
      );
      expect(runtime.briefed).toHaveBeenCalledWith(
        FAILING_TEST,
        expect.objectContaining({ on: 'run.starting' }),
        [
          expect.objectContaining({ status: 'done' }),
          expect.objectContaining({ status: 'done' }),
        ],
      );
    });

    it('still lets the run start when a step failed, saying the hook could not add its text', async () => {
      const { before, take } = setUp(
        [FAILING_TEST],
        () => failed('extract', 'was answered 503'),
        () => 'holds',
        () => ({ kind: 'failed', because: 'No such key: test' }),
      );

      await expect(before.decide(TASK, runStarting())).resolves.toEqual(
        added(
          'Hook failing-test could not add its text. Step extract failed: server-error',
        ).withFailure(),
      );
      expect(take).toHaveBeenCalledTimes(1);
    });

    it('adds nothing when the hook wrote nothing', async () => {
      const { before } = setUp(
        [FAILING_TEST],
        (request) => done(request.step),
        () => 'holds',
        () => ({ kind: 'text', text: '  ' }),
      );

      await expect(before.decide(TASK, runStarting())).resolves.toEqual(
        ALLOWED,
      );
    });

    it('adds nothing from a hook that denies the run', async () => {
      const { before, runtime } = setUp(
        [FAILING_TEST],
        () => ({ ...done('extract'), denyReason: 'the build is red' }),
        () => 'holds',
        () => ({ kind: 'text', text: 'The failing test is api.spec.ts' }),
      );

      expect((await before.decide(TASK, runStarting())).denies).toBe(true);
      expect(runtime.briefed).not.toHaveBeenCalled();
    });

    it('adds the text of every hook in turn', async () => {
      const { before } = setUp(
        [
          FAILING_TEST,
          hookNamed('owners', ['ask'], { on: 'run.starting', briefs: true }),
        ],
        (request) => done(request.step),
        () => 'holds',
        (hook) => ({ kind: 'text', text: `From ${hook.key.value}` }),
      );

      expect(
        (await before.decide(TASK, runStarting())).sections.map(
          (each) => each.hook,
        ),
      ).toEqual(['failing-test', 'owners']);
    });
  });

  it('skips a hook in a replay when a step is not read-only, and still runs the others', async () => {
    const { before, take } = setUp(
      [
        hookNamed('ticket', ['open'], { on: 'run.starting', blocks: true }),
        hookNamed('brief', ['extract'], { on: 'run.starting' }),
      ],
      (request) => done(request.step),
      () => 'holds',
      () => null,
      (hook) =>
        hook.key.value === 'ticket'
          ? 'Step open calls linear.create-issue, which is not read-only.'
          : null,
    );

    await expect(
      before.decide(TASK, runStarting(), null, { kind: 'replay', planned: [] }),
    ).resolves.toEqual(
      HookDecision.allowed(
        [],
        [
          SkippedHook.of(
            HookKey.of('ticket'),
            'Step open calls linear.create-issue, which is not read-only.',
          ),
        ],
      ),
    );
    expect(take.mock.calls.map(([request]) => request.hook.key.value)).toEqual([
      'brief',
    ]);
  });

  it('skips a broken hook in a replay, even one that blocks, and says why', async () => {
    const { before, take } = setUp([brokenHook('dba', true)], () =>
      done('check'),
    );

    await expect(
      before.decide(TASK, runStarting(), null, { kind: 'replay', planned: [] }),
    ).resolves.toEqual(
      HookDecision.allowed(
        [],
        [
          SkippedHook.of(
            HookKey.of('dba'),
            'The hook is broken. Reason: when No such key: gone',
          ),
        ],
      ),
    );
    expect(take).not.toHaveBeenCalled();
  });

  it('asks for the hooks a replay plans in place of the live ones, and only for a replay', async () => {
    const { before, runtime } = setUp(
      [hookNamed('extract', ['read'], { on: 'run.starting' })],
      (request) => done(request.step),
    );
    const planned = [
      {
        key: HookKey.of('extract'),
        definition: { key: 'extract', on: 'run.starting', steps: [] },
      },
    ];

    await before.decide(TASK, runStarting(), null, {
      kind: 'replay',
      planned,
    });
    await before.decide(TASK, runStarting());

    expect(runtime.listening.mock.calls).toEqual([
      [TASK.teamId, 'run.starting', planned],
      [TASK.teamId, 'run.starting', []],
    ]);
  });

  it('runs every matching hook outside a replay, read-only or not', async () => {
    const { before, take } = setUp(
      [hookNamed('ticket', ['open'], { on: 'run.starting' })],
      (request) => done(request.step),
      () => 'holds',
      () => null,
      () => 'Step open calls linear.create-issue, which is not read-only.',
    );

    await expect(before.decide(TASK, runStarting())).resolves.toEqual(ALLOWED);
    expect(take).toHaveBeenCalledTimes(1);
  });

  it('denies when the condition of a blocking hook took too long, and goes on where the hook continues', async () => {
    const slow = () =>
      ({ unanswered: 'took too long', code: 'timeout' }) as const;
    const blocking = setUp(
      [hookNamed('dba', ['check'], { blocks: true })],
      () => done('check'),
      slow,
    );
    const continuing = setUp(
      [hookNamed('dba', ['check'])],
      () => done('check'),
      slow,
    );

    await expect(blocking.before.decide(TASK, USING)).resolves.toEqual(
      HookDecision.denied(
        'The condition of hook dba took too long, so the action was not allowed.',
      ).withFailure(),
    );
    await expect(continuing.before.decide(TASK, USING)).resolves.toEqual(
      ALLOWED_AFTER_FAILURE,
    );
    expect(blocking.take).not.toHaveBeenCalled();
    expect(continuing.take).not.toHaveBeenCalled();
  });

  it('skips a hook in a replay when its condition took too long, and says so', async () => {
    const { before } = setUp(
      [hookNamed('dba', ['check'], { blocks: true })],
      () => done('check'),
      () => ({ unanswered: 'took too long', code: 'timeout' }),
    );

    await expect(
      before.decide(TASK, USING, null, { kind: 'replay', planned: [] }),
    ).resolves.toEqual(
      HookDecision.allowed(
        [],
        [
          SkippedHook.of(
            HookKey.of('dba'),
            'The condition of the hook took too long.',
          ),
        ],
      ),
    );
  });
});
