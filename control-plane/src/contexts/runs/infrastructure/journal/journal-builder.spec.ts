import {
  AGENT_STOPPED,
  BACKGROUND_WAITING,
  HARNESS_CONNECTED,
  STEP_ENDED,
  STEP_STARTED,
  WORKING_COPY_DIFF,
} from '@runs/domain/value-objects/journal-entry-type';
import { Money } from '@runs/domain/value-objects/money.vo';
import { encodedFacts } from '@runs/infrastructure/journal/control-plane-facts';
import { JournalBuilder } from '@runs/infrastructure/journal/journal-builder';
import type { Journalled } from '@runs/infrastructure/journal/journalled';
import { describe, expect, it } from 'vitest';

type Row = Omit<Journalled, 'at'>;

const encoded = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64');

const event = (type: string, data: Record<string, unknown>): Row => ({
  type,
  message: null,
  data: encoded(data),
});

const connected = (): Row =>
  event(HARNESS_CONNECTED, {
    protocol: 'acp/1',
    events: 1,
    session: 'session_1',
    reports: {
      background: false,
      selfStartedTurns: false,
      turnUsage: true,
      commandOutput: false,
    },
  });

const said = (role: 'agent' | 'user' | 'thought', text: string, id = 'm1') =>
  event('message', { id, role, text });

const tool = (call: Record<string, unknown>) =>
  event('tool.changed', { title: 'a tool', ...call });

const printed = (id: string, text: string, replace = true) =>
  event('tool.output', { id, text, replace });

const clock = (at: number) => new Date(2026, 7, 29, 12, 0, at);

const listening = (began: Date | null = null) => {
  const builder = new JournalBuilder(began);
  builder.take({ ...connected(), at: began ?? clock(0) });
  return builder;
};

const read = (...rows: Row[]) => {
  const builder = listening();
  rows.forEach((each, at) => {
    builder.take({ ...each, at: clock(at) });
  });
  return builder;
};

const nowhere = { locations: [], input: null, output: null, change: null };

const withoutTime = (builder: JournalBuilder) =>
  builder.steps().map(({ ms: _ms, startedAt: _startedAt, ...step }) => step);

describe('JournalBuilder', () => {
  it('puts the chunks of one message back together', () => {
    const builder = read(
      said('agent', 'Reproduced '),
      said('agent', 'on restart.'),
    );

    expect(withoutTime(builder)).toEqual([
      {
        kind: 'message',
        text: 'Reproduced on restart.',
        status: null,
        tool: null,
        detail: null,
        ...nowhere,
      },
    ]);
  });

  it('takes a whole message in place of the chunks it had', () => {
    const builder = read(
      said('agent', 'Draft', 'm1'),
      event('message', {
        id: 'm1',
        role: 'agent',
        text: 'Reproduced on restart.',
        replace: true,
      }),
    );

    expect(builder.steps().map((step) => step.text)).toEqual([
      'Reproduced on restart.',
    ]);
  });

  it('marks a turn the agent started by itself', () => {
    const builder = read(
      event('turn.started', { turn: 1, origin: 'prompt' }),
      said('agent', 'Started the tests.', 'm1'),
      event('turn.started', { turn: 2, origin: 'self' }),
      said('agent', 'The tests pass.', 'm2'),
    );

    expect(builder.steps().map((step) => [step.kind, step.text])).toEqual([
      ['message', 'Started the tests.'],
      ['turn', ''],
      ['message', 'The tests pass.'],
    ]);
  });

  it('keeps what the session last did and the background work it last listed', () => {
    const builder = read(
      event('session.state', { state: 'running' }),
      event('background.changed', {
        items: [{ id: 't1', kind: 'command', description: 'npx vitest run' }],
      }),
      event('session.state', { state: 'needs-action' }),
    );

    expect(builder.activity()).toBe('needs-action');
    expect(builder.background()).toEqual([
      { id: 't1', kind: 'command', description: 'npx vitest run' },
    ]);
  });

  it('says the run waits for background work only while the runner waits for it', () => {
    const vitest = { id: 't1', kind: 'command', description: 'npx vitest run' };
    const idle = [
      event('session.state', { state: 'idle' }),
      event('background.changed', {
        items: [{ id: 't1', kind: 'command', description: 'npx vitest run' }],
      }),
    ];

    expect(read(...idle).activity()).toBe('working');
    expect(
      read(...idle, event(BACKGROUND_WAITING, { tasks: [vitest] })).activity(),
    ).toBe('waiting-for-background');
    expect(
      read(
        ...idle,
        event(BACKGROUND_WAITING, { tasks: [vitest] }),
        event(AGENT_STOPPED, {}),
      ).activity(),
    ).toBeNull();
  });

  it('starts a new message where the harness starts one', () => {
    const builder = read(
      said('agent', 'Reproduced it.', 'm1'),
      said('agent', 'Fixed it.', 'm2'),
    );

    expect(builder.steps().map((step) => step.text)).toEqual([
      'Reproduced it.',
      'Fixed it.',
    ]);
  });

  it('keeps thoughts apart from messages', () => {
    const builder = read(
      said('thought', 'The queue looks stuck.'),
      said('agent', 'Draining it.'),
    );

    expect(builder.steps().map((step) => step.kind)).toEqual([
      'thought',
      'message',
    ]);
  });

  it('says how long each thing took, and the run as a whole', () => {
    const builder = read(
      said('thought', 'Weighing it.', 'm1'),
      said('thought', ' Still weighing.', 'm1'),
      said('agent', 'Done.', 'm2'),
    );

    expect(builder.steps()[0]?.ms).toBe(1_000);
    expect(builder.ms()).toBe(2_000);
  });

  it('says when each step began', () => {
    const builder = read(
      said('thought', 'Weighing it.', 'm1'),
      said('agent', 'Done.', 'm2'),
    );

    expect(builder.steps().map((step) => step.startedAt)).toEqual([
      clock(0),
      clock(1),
    ]);
  });

  it('leaves the time the run waited for a person out of how long it took', () => {
    const builder = listening();
    builder.take({
      type: 'run.paused',
      at: clock(5),
      message: null,
      data: null,
    });
    for (const at of [0, 2, 60, 63]) {
      builder.take({ ...said('agent', 'Working.'), at: clock(at) });
    }

    expect(builder.ms()).toBe(5_000);
  });

  it('gives no length for a run that wrote nothing', () => {
    expect(new JournalBuilder().ms()).toBeNull();
  });

  it('folds a tool and how it went into one step', () => {
    const builder = read(
      tool({
        id: 'toolu_1',
        title: 'ToolSearch',
        kind: 'other',
        status: 'pending',
      }),
      tool({
        id: 'toolu_1',
        title: 'ToolSearch',
        kind: 'other',
        status: 'completed',
      }),
    );

    expect(withoutTime(builder)).toEqual([
      {
        kind: 'tool',
        text: 'ToolSearch',
        status: 'completed',
        tool: 'other',
        detail: null,
        ...nowhere,
      },
    ]);
    expect(builder.steps()[0]?.ms).toBe(1_000);
  });

  it('keeps two tools apart', () => {
    const builder = read(
      tool({ id: 'a', title: 'Read' }),
      tool({ id: 'b', title: 'Write' }),
      tool({ id: 'a', title: 'Read', status: 'failed' }),
    );

    expect(
      builder.steps().map(({ kind, text, status }) => ({ kind, text, status })),
    ).toEqual([
      { kind: 'tool', text: 'Read', status: 'failed' },
      { kind: 'tool', text: 'Write', status: null },
    ]);
  });

  it('takes the command and its output from the answer', () => {
    const builder = read(
      tool({ id: 'b1', title: 'Terminal', kind: 'execute', status: 'pending' }),
      tool({
        id: 'b1',
        title: 'ls -la /workspaces',
        kind: 'execute',
        status: 'completed',
      }),
      printed('b1', 'total 0\ndrwxr-xr-x .'),
    );

    expect(withoutTime(builder)).toEqual([
      {
        kind: 'tool',
        text: 'ls -la /workspaces',
        status: 'completed',
        tool: 'execute',
        detail: 'total 0\ndrwxr-xr-x .',
        ...nowhere,
      },
    ]);
  });

  it('adds what a command prints to what it printed before, until the harness gives all of it', () => {
    const builder = read(
      tool({ id: 'b4', title: 'npm test', kind: 'execute' }),
      printed('b4', 'PASS a.spec.ts\n', false),
      printed('b4', 'PASS b.spec.ts', false),
    );

    expect(builder.steps()[0]?.detail).toBe('PASS a.spec.ts\nPASS b.spec.ts');

    builder.take({ ...printed('b4', 'Tests: 2 passed'), at: clock(3) });

    expect(builder.steps()[0]?.detail).toBe('Tests: 2 passed');
  });

  it('takes the answer out of the code fence it arrives in', () => {
    const builder = read(
      tool({ id: 'b3', title: 'Terminal' }),
      printed('b3', '```console\ntotal 0\n```'),
    );

    expect(builder.steps()[0]?.detail).toBe('total 0');
  });

  it('keeps only as much of an answer as anyone would read, with its end, where tests say how they went', () => {
    const builder = read(
      tool({ id: 'b2', title: 'Terminal' }),
      printed('b2', `${'x\n'.repeat(4_500)}Tests: 177 passed`),
    );
    const detail = builder.steps()[0]?.detail ?? '';

    expect(detail.length).toBeLessThanOrEqual(4_000);
    expect(detail).toMatch(/^x\n/);
    expect(detail).toMatch(/lines omitted …\n[\s\S]*Tests: 177 passed$/);
  });

  it('keeps the latest diff of the working copy the runner journalled', () => {
    const diffed = {
      checkouts: [
        { path: 'api', diff: '@@ -1 +1 @@\n-a\n+b', changedLines: 2 },
      ],
    };

    expect(
      read(
        event(WORKING_COPY_DIFF, { checkouts: [] }),
        event(WORKING_COPY_DIFF, diffed),
      ).workingCopyDiff(),
    ).toEqual([{ ...diffed.checkouts[0], changedSinceStart: null }]);
    expect(read().workingCopyDiff()).toBeNull();
  });

  it('keeps whether the run left a checkout other than the commit it began on, where the runner told', () => {
    const told = (changedSinceStart: boolean) =>
      read(
        event(WORKING_COPY_DIFF, {
          checkouts: [
            { path: 'api', diff: '', changedLines: 0, changedSinceStart },
          ],
        }),
      ).workingCopyDiff()?.[0]?.changedSinceStart;

    expect(told(false)).toBe(false);
    expect(told(true)).toBe(true);
  });

  it('drops an earlier diff of the working copy once a later one failed or cannot be read', () => {
    const diffed = {
      checkouts: [{ path: 'api', diff: '', changedLines: 0 }],
    };

    expect(
      read(
        event(WORKING_COPY_DIFF, diffed),
        event(WORKING_COPY_DIFF, {
          checkouts: null,
          failed: 'could not diff api',
        }),
      ).workingCopyDiff(),
    ).toBeNull();
    expect(
      read(
        event(WORKING_COPY_DIFF, diffed),
        event(WORKING_COPY_DIFF, { checkouts: [{ path: 'api' }] }),
      ).workingCopyDiff(),
    ).toBeNull();
  });

  it('keeps the locations a tool touched, down to the line', () => {
    const builder = read(
      tool({
        id: 'r1',
        title: 'Read',
        kind: 'read',
        locations: [
          { path: '/workspace/app.module.ts', line: 126 },
          { path: '/workspace/main.ts' },
        ],
      }),
    );

    expect(builder.steps()[0]?.locations).toEqual([
      { path: '/workspace/app.module.ts', line: 126 },
      { path: '/workspace/main.ts', line: null },
    ]);
    expect(builder.trail().calls[0]?.paths).toEqual([
      '/workspace/app.module.ts',
      '/workspace/main.ts',
    ]);
  });

  it('keeps the input and the output of a tool', () => {
    const input = { pattern: 'queue', path: 'src' };
    const builder = read(
      tool({ id: 'g1', title: 'Grep', input }),
      tool({ id: 'g1', title: 'Grep', input, output: { matches: 3 } }),
    );

    const steps = builder.steps();
    expect(steps[0]?.input).toBe(
      '{\n  "pattern": "queue",\n  "path": "src"\n}',
    );
    expect(steps[0]?.output).toBe('{\n  "matches": 3\n}');
  });

  it('keeps a rewrite as what the file was and what it became', () => {
    const builder = read(
      tool({ id: 'e1', title: 'Edit' }),
      tool({
        id: 'e1',
        title: 'Edit',
        kind: 'edit',
        status: 'completed',
        files: [
          {
            path: '/workspace/queue.ts',
            operation: 'update',
            before: 'const retries = 3;',
            after: 'const retries = 500;',
          },
        ],
      }),
    );

    expect(builder.steps()[0]?.change).toEqual({
      path: '/workspace/queue.ts',
      before: 'const retries = 3;',
      after: 'const retries = 500;',
    });
  });

  it('keeps no change for an edit that did not go through', () => {
    const edit = {
      id: 'e1',
      title: 'Edit',
      kind: 'edit',
      files: [{ path: '/workspace/queue.ts', operation: 'update', after: 'x' }],
    };
    const builder = read(
      tool({ ...edit, status: 'pending' }),
      tool({ ...edit, status: 'failed' }),
    );

    expect(builder.steps()[0]?.change).toBeNull();
  });

  it('passes over an event that lacks what it must say', () => {
    const builder = read(
      event('plan.changed', {}),
      event('child.message', { from: 'child' }),
      tool({ id: 'a', locations: 'not a list' }),
      event('context.changed', { used: 'many', size: 1 }),
      said('agent', 'Still here.'),
    );

    expect(builder.steps().map((step) => step.text)).toEqual(['Still here.']);
    expect(builder.spent()).toBeNull();
  });

  it('reads what the agent said it meant to do', () => {
    const builder = read(
      event('plan.changed', {
        entries: [
          { content: 'Reproduce it', status: 'completed' },
          { content: 'Cap the retries', status: 'pending' },
        ],
      }),
    );

    const steps = builder.steps();
    expect(steps[0]?.kind).toBe('planned');
    expect(steps[0]?.text).toBe('Planned 2 steps');
    expect(steps[0]?.detail).toBe(
      '[completed] Reproduce it\n[pending] Cap the retries',
    );
  });

  it('keeps what the run spent', () => {
    const builder = read(
      event('context.changed', {
        used: 12_173,
        size: 200_000,
        cost: { amount: 0.0664917, currency: 'USD' },
      }),
    );

    expect(builder.spent()).toEqual({
      used: 12_173,
      size: 200_000,
      cost: Money.of(0.0664917, 'USD'),
    });
    expect(builder.spentBySession().get('session_1')).toEqual(builder.spent());
    expect(builder.steps()).toEqual([]);
  });

  it('keeps the context of a cost it cannot read, and says its usage is unreadable', () => {
    for (const cost of [
      { amount: 3, currency: 'credits' },
      { amount: -0.5, currency: 'USD' },
      { amount: 'free', currency: 'USD' },
    ]) {
      const builder = read(
        event('context.changed', { used: 12_173, size: 200_000, cost }),
      );

      expect(builder.spent()).toEqual({
        used: 12_173,
        size: 200_000,
        cost: null,
      });
      expect(builder.usageUnreadable()).toBe(true);
    }
  });

  it('gives no price to a cost the harness guessed, and still reads its usage', () => {
    const builder = read(
      event('context.changed', {
        used: 12_173,
        size: 200_000,
        cost: { amount: 0.6, currency: 'USD', guessed: true },
        models: ['claude-opus-9'],
      }),
    );

    expect(builder.spent()).toEqual({
      used: 12_173,
      size: 200_000,
      cost: null,
    });
    expect(builder.trail().spending).toMatchObject([{ cost: null }]);
    expect(builder.usageUnreadable()).toBe(false);
  });

  it('reads usage as readable where every turn and context change reports it as it should, or reports none', () => {
    const builder = read(
      event('turn.ended', { turn: 1, stop: 'ended' }),
      event('turn.ended', { turn: 2, stop: 'ended', usage: { input: 3 } }),
      event('context.changed', { used: 10, size: 200 }),
      event('context.changed', {
        used: 12,
        size: 200,
        cost: { amount: 0.01, currency: 'USD' },
      }),
    );

    expect(builder.usageUnreadable()).toBe(false);
  });

  it('adds up the tokens each turn reported, count by count', () => {
    const builder = read(
      event('turn.ended', {
        turn: 1,
        stop: 'ended',
        usage: { input: 3, output: 5, cacheRead: 100 },
      }),
      event('turn.ended', {
        turn: 2,
        stop: 'ended',
        usage: { input: 2, output: 1, cacheRead: 50 },
      }),
    );

    expect(builder.tokens()).toMatchObject({
      input: 5,
      output: 6,
      cacheRead: 150,
      cacheWrite: null,
    });
    expect(builder.steps()).toEqual([]);
  });

  it('keeps what the runner reported about egress, and nothing when it did not check', () => {
    const checked = (data: string | null) => {
      const builder = new JournalBuilder();
      builder.take({
        type: 'egress.checked',
        at: clock(1),
        message: null,
        data,
      });
      return builder.egressEnforcement();
    };

    expect(checked(encoded({ enforced: true }))).toBe('enforced');
    expect(checked(encoded({ enforced: false }))).toBe('not-enforced');
    expect(checked(encoded({ enforced: 'yes' }))).toBeNull();
    expect(checked(null)).toBeNull();
    expect(new JournalBuilder().egressEnforcement()).toBeNull();
  });

  it('knows the context overflowed when a turn failed with the harness saying the prompt is too long', () => {
    const builder = read(
      event('context.changed', { used: 145_948, size: 200_000 }),
      event('turn.ended', {
        turn: 1,
        stop: 'failed',
        reason: 'error',
        error: 'Internal error: Prompt is too long',
      }),
    );

    expect(builder.contextOverflowed()).toBe(true);
    expect(builder.spent()).toMatchObject({ used: 145_948, size: 200_000 });
  });

  it('does not take another failure, or a turn that ended, for an overflow', () => {
    expect(
      read(
        event('turn.ended', {
          turn: 1,
          stop: 'failed',
          error: 'API Error: 529 Overloaded',
        }),
      ).contextOverflowed(),
    ).toBe(false);
    expect(
      read(
        event('turn.ended', {
          turn: 1,
          stop: 'ended',
          error: 'Prompt is too long',
        }),
      ).contextOverflowed(),
    ).toBe(false);
    expect(
      read(
        event('turn.ended', { turn: 1, stop: 'failed' }),
      ).contextOverflowed(),
    ).toBe(false);
  });

  it('keeps a subagent overflow to the subagent', () => {
    const builder = read(
      event('child.changed', { child: 'child_1', title: 'Explore' }),
      event('turn.ended', {
        session: 'child_1',
        turn: 1,
        stop: 'failed',
        error: 'Prompt is too long',
      }),
    );

    expect(builder.contextOverflowed()).toBe(false);
  });

  it('knows no tokens where no turn reported any', () => {
    const builder = read(event('turn.ended', { turn: 1, stop: 'ended' }));

    expect(builder.tokens()).toMatchObject({
      input: null,
      output: null,
      cacheRead: null,
      cacheWrite: null,
    });
    expect(builder.usageUnreadable()).toBe(false);
  });

  it('says its usage is unreadable where a turn’s end does not read at all', () => {
    const builder = read({
      type: 'turn.ended',
      message: null,
      data: Buffer.from('not usage').toString('base64'),
    });

    expect(builder.usageUnreadable()).toBe(true);
  });

  it('counts none of the tokens of a turn whose counts are not whole numbers of tokens, and says its usage is unreadable', () => {
    const builder = read(
      event('turn.ended', {
        turn: 1,
        stop: 'ended',
        usage: { input: -1, output: 2.5, cacheRead: '7', cacheWrite: 4 },
      }),
    );

    expect(builder.tokens()).toMatchObject({
      input: null,
      output: null,
      cacheRead: null,
      cacheWrite: null,
    });
    expect(builder.usageUnreadable()).toBe(true);
  });

  describe('what tools reported their models used', () => {
    const call = {
      attempt: 1,
      tool: 'clairic.extract',
      integration: 'clairic',
      hook: null,
      model: 'clairic-1',
      inputTokens: 900,
      outputTokens: 40,
      cost: { amount: 0.0009, currency: 'USD' },
    };
    const metered = (stored: Record<string, unknown>): Row => ({
      type: 'tool.metered',
      message: null,
      data: Buffer.from(JSON.stringify(stored), 'utf8').toString('base64'),
    });

    it('adds up what each call used', () => {
      const builder = read(
        {
          type: 'tool.metered',
          message: null,
          data: encodedFacts({ type: 'tool.metered', at: clock(1), call }),
        },
        metered({ ...call, cost: null }),
      );

      expect(builder.metered()).toMatchObject({
        calls: 2,
        inputTokens: 1_800,
        outputTokens: 80,
      });
      expect(builder.usageUnreadable()).toBe(false);
    });

    it('says its usage is unreadable where a call’s report has a field renamed', () => {
      const { inputTokens, ...rest } = call;
      const builder = read(metered({ ...rest, input_tokens: inputTokens }));

      expect(builder.metered().calls).toBe(0);
      expect(builder.usageUnreadable()).toBe(true);
    });

    it('says its usage is unreadable where a call’s cost is not a cost', () => {
      for (const cost of [
        { amount: -1, currency: 'USD' },
        { amount: 1, currency: 'usd' },
        { amount: '1', currency: 'USD' },
      ]) {
        const builder = read(metered({ ...call, cost }));

        expect(builder.metered().calls).toBe(0);
        expect(builder.usageUnreadable()).toBe(true);
      }
    });

    it('says its usage is unreadable where a call’s report does not read at all', () => {
      const builder = read({
        type: 'tool.metered',
        message: null,
        data: Buffer.from('{"tool":', 'utf8').toString('base64'),
      });

      expect(builder.usageUnreadable()).toBe(true);
    });
  });

  it('passes over what it has nothing to show for', () => {
    const builder = read(
      event('turn.started', { turn: 1, origin: 'prompt' }),
      event('session.state', { state: 'running' }),
      event('background.changed', { items: [] }),
      said('user', 'Fix the queue.'),
      event('harness.frame', { protocol: 'acp/1', data: {} }),
    );

    expect(builder.steps()).toEqual([]);
  });

  describe('what happened around the agent', () => {
    const began = (step: string, id: string, at: number): Journalled => ({
      type: STEP_STARTED,
      at: clock(at),
      message: step,
      data: encoded({ id }),
    });

    const ended = (
      step: string,
      at: number,
      ending: { id?: string; failed?: boolean; output?: string },
    ): Journalled => ({
      type: STEP_ENDED,
      at: clock(at),
      message: step,
      data: encoded(ending),
    });

    const hooks = (builder: JournalBuilder) =>
      builder.steps().map(({ kind, text, status, detail, ms, startedAt }) => ({
        kind,
        text,
        status,
        detail,
        ms,
        startedAt,
      }));

    it('shows a hook as running from when it starts', () => {
      const builder = listening(clock(0));
      builder.take(began('setup', 's1', 4));

      expect(hooks(builder)).toEqual([
        {
          kind: 'hook',
          text: 'setup',
          status: 'running',
          detail: null,
          ms: 0,
          startedAt: clock(4),
        },
      ]);
    });

    it('ends the step a hook started, with how long it ran and what it printed', () => {
      const builder = listening(clock(0));
      builder.take(began('setup', 's1', 4));
      builder.take(
        ended('setup', 55, { id: 's1', output: 'added 312 packages' }),
      );
      builder.take({ ...said('agent', 'Working.'), at: clock(56) });

      const seen = hooks(builder);
      const hook = seen[0];
      expect(hook).toEqual({
        kind: 'hook',
        text: 'setup',
        status: 'completed',
        detail: 'added 312 packages',
        ms: 51_000,
        startedAt: clock(4),
      });
      expect(seen[1]?.kind).toBe('message');
    });

    it('keeps the start and the end of a long output, where a failed hook prints its error', () => {
      const lines = Array.from(
        { length: 100 },
        (_, at) => `${String(at).padStart(3, '0')} ${'x'.repeat(45)}`,
      );
      const builder = listening(clock(0));
      builder.take(began('setup', 's1', 1));
      builder.take(
        ended('setup', 2, {
          id: 's1',
          failed: true,
          output: [...lines, 'sh: 1: make: not found'].join('\n'),
        }),
      );

      expect(hooks(builder)[0]?.detail).toBe(
        [
          ...lines.slice(0, 20),
          '… 23 lines omitted …',
          ...lines.slice(43),
          'sh: 1: make: not found',
        ].join('\n'),
      );
    });

    it('keeps apart hooks that run at the same time', () => {
      const builder = listening(clock(0));
      builder.take(began('setup', 'web', 1));
      builder.take(began('setup', 'api', 2));
      builder.take(ended('setup', 5, { id: 'api', failed: true }));
      builder.take(ended('setup', 9, { id: 'web', output: 'installed' }));

      expect(
        hooks(builder).map(({ status, detail, ms }) => [status, detail, ms]),
      ).toEqual([
        ['completed', 'installed', 8_000],
        ['failed', null, 3_000],
      ]);
    });

    it('keeps a hook that only reported its end as a step of no length', () => {
      const builder = listening(clock(0));
      builder.take(
        ended('restore', 3, {
          output: 'Kept the workspace this sandbox restored',
        }),
      );

      expect(hooks(builder)).toEqual([
        {
          kind: 'hook',
          text: 'restore',
          status: 'completed',
          detail: 'Kept the workspace this sandbox restored',
          ms: 0,
          startedAt: clock(3),
        },
      ]);
    });

    it('leaves a hook that never ended as it started, as it leaves a tool call', () => {
      const builder = listening(clock(0));
      builder.take(began('archive', 'a1', 2));
      builder.take({ ...tool({ id: 't1', status: 'pending' }), at: clock(3) });

      expect(
        hooks(builder).map(({ kind, status, ms }) => [kind, status, ms]),
      ).toEqual([
        ['hook', 'running', 0],
        ['tool', 'pending', 0],
      ]);
    });

    it('reads a hook whose report it cannot read as a step that only ended', () => {
      const builder = listening(clock(0));
      builder.take(began('prepare', 'p1', 1));
      builder.take({
        type: STEP_ENDED,
        at: clock(4),
        message: 'prepare',
        data: Buffer.from('not json').toString('base64'),
      });

      expect(hooks(builder).map(({ status, ms }) => [status, ms])).toEqual([
        ['running', 0],
        ['completed', 0],
      ]);
    });

    it('shows a pool failing to provision a runner as a failed hook step', () => {
      const builder = new JournalBuilder();
      builder.take({
        type: 'provision.failed',
        at: clock(2),
        message: null,
        data: encoded({
          failure: 'unreachable',
          detail: 'connect ECONNREFUSED 10.0.0.4:443',
        }),
      });

      const steps = builder.steps();
      expect(steps[0]?.kind).toBe('hook');
      expect(steps[0]?.status).toBe('failed');
      expect(steps[0]?.text).toBe('Provisioning failed · unreachable');
      expect(steps[0]?.detail).toBe('connect ECONNREFUSED 10.0.0.4:443');
    });

    it('keeps apart each failure to provision a runner', () => {
      const builder = new JournalBuilder();
      for (const at of [1, 2]) {
        builder.take({
          type: 'provision.failed',
          at: clock(at),
          message: null,
          data: null,
        });
      }

      expect(
        builder.steps().map((each) => [each.kind, each.status, each.detail]),
      ).toEqual([
        ['hook', 'failed', null],
        ['hook', 'failed', null],
      ]);
    });

    const hookCalled = (over: Record<string, unknown> = {}) =>
      encoded({
        hook: 'core/grafana-reads',
        step: 'notify',
        kind: 'call',
        target: 'slack.post-message',
        request: { channel: 'C1', text: 'Searched Grafana' },
        response: { ok: true },
        status: null,
        failed: false,
        startedAt: clock(3).toISOString(),
        ms: 250,
        ...over,
      });

    it('shows a hook calling out as a hook step with what it sent and got back', () => {
      const builder = new JournalBuilder(clock(0));
      builder.take({
        type: 'hook.called',
        at: clock(4),
        message: 'Hook core/grafana-reads · notify → slack.post-message',
        data: hookCalled(),
      });

      expect(builder.steps()).toEqual([
        {
          kind: 'hook',
          text: 'Hook core/grafana-reads · notify → slack.post-message',
          status: 'ok',
          tool: 'slack.post-message',
          detail: null,
          ms: 250,
          startedAt: clock(3),
          locations: [],
          input: JSON.stringify(
            { channel: 'C1', text: 'Searched Grafana' },
            null,
            2,
          ),
          output: JSON.stringify({ ok: true }, null, 2),
          change: null,
        },
      ]);
    });

    it('shows a hook call that failed as failed', () => {
      const builder = new JournalBuilder(clock(0));
      builder.take({
        type: 'hook.called',
        at: clock(4),
        message: null,
        data: hookCalled({
          failed: true,
          status: 502,
          response: 'Bad Gateway',
        }),
      });

      const steps = builder.steps();
      expect(steps[0]?.status).toBe('failed');
      expect(steps[0]?.output).toBe('Bad Gateway');
    });

    it('places each call of the trail at its own step of the journal, with hook calls between the calls', () => {
      const builder = listening(clock(0));
      builder.take({ ...tool({ id: 't1', title: 'Read a.ts' }), at: clock(2) });
      builder.take({ ...tool({ id: 't2', title: 'Read b.ts' }), at: clock(8) });
      for (const at of [1, 5]) {
        builder.take({
          type: 'hook.called',
          at: clock(at + 1),
          message: null,
          data: hookCalled({ startedAt: clock(at).toISOString() }),
        });
      }
      const steps = builder.steps();

      expect(steps.map((step) => step.kind)).toEqual([
        'hook',
        'tool',
        'hook',
        'tool',
      ]);
      expect(
        builder
          .trail()
          .calls.map((call) => [call.title, steps[call.position]?.text]),
      ).toEqual([
        ['Read a.ts', 'Read a.ts'],
        ['Read b.ts', 'Read b.ts'],
      ]);
    });

    it('puts a hook call where it happened among what the agent did', () => {
      const builder = listening(clock(0));
      builder.take({
        type: 'hook.called',
        at: clock(6),
        message: null,
        data: hookCalled({ startedAt: clock(5).toISOString() }),
      });
      builder.take({ ...said('thought', 'Looking.', 'm1'), at: clock(2) });
      builder.take({ ...said('agent', 'Found it.', 'm2'), at: clock(8) });

      expect(builder.steps().map((each) => each.kind)).toEqual([
        'thought',
        'hook',
        'message',
      ]);
      expect(builder.marks().endedAt).toEqual(clock(8));
    });

    it('passes over a hook call it cannot read', () => {
      const builder = new JournalBuilder(clock(0));
      builder.take({
        type: 'hook.called',
        at: clock(4),
        message: null,
        data: Buffer.from('not json').toString('base64'),
      });

      expect(builder.steps()).toEqual([]);
    });

    it('shows what a hook added to the briefing as a hook step', () => {
      const builder = new JournalBuilder(clock(0));
      builder.take({
        type: 'hook.briefed',
        at: clock(2),
        message: null,
        data: encodedFacts({
          type: 'hook.briefed',
          at: clock(2),
          hook: 'failing-test',
          text: 'api.spec.ts fails',
        }),
      });

      expect(builder.steps()).toEqual([
        expect.objectContaining({
          kind: 'hook',
          text: 'Hook failing-test added to the briefing',
          status: 'ok',
          tool: null,
          detail: 'api.spec.ts fails',
          startedAt: clock(2),
        }),
      ]);
    });

    it('times setup from the first runner entry, not the run creation, to the end of the agent, and names the runner steps that ended by the ready working copy', () => {
      const builder = new JournalBuilder(clock(0));
      builder.take(began('restore', 'r1', 3));
      builder.take(ended('restore', 5, { id: 'r1' }));
      builder.take(began('setup', 's1', 5));
      builder.take(began('setup', 's2', 6));
      builder.take(ended('setup', 9, { id: 's2' }));
      builder.take(ended('setup', 20, { id: 's1', failed: true }));
      builder.take(ended('setup', 20, { output: 'Skipped setup for web' }));
      builder.take(began('prepare', 'p1', 20));
      builder.take(began('branch', 'b1', 20));
      builder.take(ended('branch', 23, { id: 'b1' }));
      builder.take({
        type: 'working-copy.ready',
        at: clock(21),
        message: '/workspaces/run_1',
        data: null,
      });
      builder.take({ ...connected(), at: clock(21) });
      builder.take({ ...said('agent', 'Working.'), at: clock(25) });
      builder.take({ ...said('agent', 'Done.', 'm2'), at: clock(30) });
      builder.take({
        type: AGENT_STOPPED,
        at: clock(32),
        message: null,
        data: null,
      });
      builder.take(began('archive', 'a1', 40));
      builder.take(ended('archive', 43, { id: 'a1' }));

      expect(builder.trail().timing).toEqual({
        startedAt: clock(3),
        readyAt: clock(21),
        agentEndedAt: clock(32),
        setupSteps: [
          { name: 'restore', ms: 2000 },
          { name: 'setup', ms: 15_000 },
          { name: 'setup', ms: 3000 },
        ],
      });
    });

    it('has no setup steps before the working copy is ready, no agent end before the agent works, and no timing without a runner entry', () => {
      const ready = new JournalBuilder(clock(0));
      ready.take(began('setup', 's1', 2));
      ready.take(ended('setup', 8, { id: 's1' }));

      expect(ready.trail().timing).toEqual({
        startedAt: clock(2),
        readyAt: null,
        agentEndedAt: null,
        setupSteps: [],
      });
      expect(new JournalBuilder(clock(0)).trail().timing).toBeNull();
    });

    it('says where the run turned from preparing to working', () => {
      const builder = listening(clock(0));
      builder.take({
        type: 'working-copy.ready',
        at: clock(4),
        message: '/workspaces/run_1',
        data: null,
      });
      builder.take({ ...said('agent', 'Working.'), at: clock(6) });
      builder.take({
        type: 'completed',
        at: clock(9),
        message: null,
        data: null,
      });

      expect(builder.marks()).toEqual({
        startedAt: clock(0),
        readyAt: clock(4),
        firstAgentUpdateAt: clock(6),
        lastAgentUpdateAt: clock(6),
        agentStoppedAt: null,
        endedAt: clock(9),
      });
    });

    it('marks when the agent was stopped, without a step for it', () => {
      const builder = listening();
      builder.take({ ...said('agent', 'Working.'), at: clock(2) });
      builder.take({
        type: AGENT_STOPPED,
        at: clock(5),
        message: null,
        data: null,
      });

      expect(builder.marks().agentStoppedAt).toEqual(clock(5));
      expect(builder.steps().map((step) => step.text)).toEqual(['Working.']);
    });

    it('has no marks to give for a run that never started', () => {
      expect(new JournalBuilder().marks()).toEqual({
        startedAt: null,
        readyAt: null,
        firstAgentUpdateAt: null,
        lastAgentUpdateAt: null,
        agentStoppedAt: null,
        endedAt: null,
      });
    });
  });

  describe('calls', () => {
    it('names each call by the tool the harness says it called, with its server, time and ending', () => {
      const linear = {
        id: 'a',
        title: 'mcp__linear__get_issue',
        name: 'mcp__linear__get_issue',
        input: { id: 'ENG-1' },
      };
      const builder = read(
        tool(linear),
        tool({
          id: 'b',
          title: 'Read SKILL.md',
          kind: 'read',
          status: 'completed',
          name: 'Read',
          locations: [{ path: '/workspace/.claude/skills/grafana/SKILL.md' }],
        }),
        tool({ ...linear, status: 'failed' }),
        said('agent', 'Done.'),
      );

      expect(builder.calls()).toEqual([
        {
          server: 'linear',
          tool: 'get_issue',
          requestedSkill: null,
          paths: [],
          ms: 2_000,
          ending: 'failed',
        },
        {
          server: null,
          tool: 'Read',
          requestedSkill: null,
          paths: ['/workspace/.claude/skills/grafana/SKILL.md'],
          ms: 0,
          ending: 'completed',
        },
      ]);
    });

    it('names a call by its title where the harness gives no tool name', () => {
      const builder = read(
        tool({
          id: 'a',
          title: 'Tool: sentry/resolve_issue',
          status: 'completed',
        }),
      );

      expect(builder.calls()[0]).toMatchObject({
        server: 'sentry',
        tool: 'resolve_issue',
      });
    });

    it('times a call from when it started working, leaving out the wait for approval', () => {
      const builder = read(
        tool({ id: 'a', status: 'pending' }),
        tool({ id: 'a', status: 'in_progress' }),
        tool({ id: 'a', status: 'in_progress' }),
        tool({ id: 'a', status: 'completed' }),
      );

      expect(builder.calls()[0]?.ms).toBe(2_000);
    });

    it('leaves a call that never finished untimed', () => {
      const builder = read(tool({ id: 'a', status: 'pending' }));

      expect(builder.calls()[0]).toMatchObject({
        ms: null,
        ending: 'unfinished',
      });
    });

    it('takes a call as refused only when Spotlight refused its permission, whatever it said', () => {
      const comment = {
        title: 'mcp__linear__comment',
        name: 'mcp__linear__comment',
      };
      const builder = read(
        tool({ id: 'a', ...comment }),
        event('tool.refused', { toolCallId: 'a' }),
        tool({ id: 'a', ...comment, status: 'failed' }),
        tool({ id: 'b', ...comment }),
        tool({
          id: 'b',
          ...comment,
          status: 'failed',
          output: 'User refused permission to run tool',
        }),
      );

      expect(builder.calls().map((each) => each.ending)).toEqual([
        'refused',
        'failed',
      ]);
    });

    it('stops timing a call once it completed or failed', () => {
      const builder = read(
        tool({ id: 'a', status: 'in_progress' }),
        tool({ id: 'a', status: 'completed' }),
        said('agent', 'Reading it.'),
        tool({ id: 'a', status: 'completed', output: 'late output' }),
      );

      expect(builder.calls()[0]).toMatchObject({
        ms: 1_000,
        ending: 'completed',
      });
    });

    it('leaves the time the run waited for a person out of a call that never said it was working', () => {
      const builder = listening();
      const call = (at: number, status: string) =>
        builder.take({ ...tool({ id: 'a', status }), at: clock(at) });

      call(0, 'pending');
      call(2, 'pending');
      builder.take({
        type: 'run.paused',
        at: clock(3),
        message: null,
        data: null,
      });
      call(60, 'pending');
      call(61, 'completed');

      expect(builder.calls()[0]?.ms).toBe(3_000);
    });

    it('takes a call announced twice under one id as one call', () => {
      const builder = read(
        tool({ id: 'a', status: 'pending', name: 'mcp__linear__get_issue' }),
        tool({ id: 'a', status: 'in_progress' }),
        tool({ id: 'a', status: 'completed' }),
      );

      expect(builder.calls()).toEqual([
        expect.objectContaining({
          server: 'linear',
          tool: 'get_issue',
          ms: 1_000,
          ending: 'completed',
        }),
      ]);
      expect(builder.steps()).toHaveLength(1);
    });

    it('never reads a server out of the title of a command', () => {
      const builder = read(
        tool({
          id: 'a',
          kind: 'execute',
          title: 'mcp__linear__get_issue',
          status: 'completed',
        }),
      );

      expect(builder.calls()[0]).toMatchObject({
        server: null,
        tool: 'mcp__linear__get_issue',
      });
    });

    it('reads the skill that the harness’s skill tool requested', () => {
      const builder = read(
        tool({
          id: 'a',
          title: 'Skill',
          status: 'completed',
          name: 'Skill',
          input: { skill: 'our-migrations' },
        }),
      );

      expect(builder.calls()[0]?.requestedSkill).toBe('our-migrations');
    });

    it('offers only the paths of a read, search or command as read', () => {
      const builder = read(
        tool({
          id: 'a',
          kind: 'execute',
          status: 'completed',
          name: 'Bash',
          input: { command: 'cat .claude/skills/grafana/SKILL.md' },
        }),
        tool({
          id: 'b',
          kind: 'edit',
          status: 'completed',
          name: 'Write',
          locations: [{ path: '/workspace/.claude/skills/grafana/SKILL.md' }],
          input: { file_path: '/workspace/.claude/skills/grafana/SKILL.md' },
        }),
        tool({
          id: 'c',
          kind: 'other',
          status: 'completed',
          name: 'mcp__wiki__save',
          input: { path: '.claude/skills/grafana/SKILL.md' },
        }),
      );

      expect(builder.calls().map((each) => each.paths)).toEqual([
        [
          JSON.stringify(
            { command: 'cat .claude/skills/grafana/SKILL.md' },
            null,
            2,
          ),
        ],
        [],
        [],
      ]);
    });

    it('keeps the tool’s name and working time out of the steps it shows', () => {
      const builder = read(
        tool({
          id: 'a',
          title: 'Search',
          status: 'in_progress',
          name: 'mcp__wiki__search',
        }),
      );

      expect(builder.steps()[0]).not.toHaveProperty('named');
      expect(builder.steps()[0]).not.toHaveProperty('workingAt');
    });
  });
});

describe('the trail of a journal', () => {
  it('lists each call with its tool, its ending and its place among the agent steps', () => {
    const builder = read(
      said('agent', 'Looking.'),
      tool({
        id: 't1',
        name: 'Bash',
        kind: 'execute',
        title: 'npm test',
        status: 'failed',
        input: { command: 'npm test' },
      }),
      printed('t1', 'Error: Cannot find module "vitest"'),
      event('plan.changed', { entries: [{ content: 'Fix it' }] }),
      tool({
        id: 't2',
        name: 'mcp__linear__get_issue',
        title: 'get_issue',
        status: 'completed',
      }),
    );
    const { steps, calls } = builder.trail();

    expect(steps).toBe(3);
    expect(calls.map(({ startedAt: _startedAt, ...call }) => call)).toEqual([
      {
        step: 0,
        subagentId: null,
        server: null,
        tool: 'Bash',
        kind: 'execute',
        title: 'npm test',
        paths: [],
        input: JSON.stringify({ command: 'npm test' }, null, 2),
        inputCut: false,
        output: {
          head: 'Error: Cannot find module "vitest"',
          omittedLines: 0,
          tail: '',
          failureLines: ['Error: Cannot find module "vitest"'],
        },
        ending: 'failed',
        position: 1,
      },
      {
        step: 2,
        subagentId: null,
        server: 'linear',
        tool: 'get_issue',
        kind: null,
        title: 'get_issue',
        paths: [],
        input: null,
        inputCut: false,
        output: null,
        ending: 'completed',
        position: 3,
      },
    ]);
  });

  it('places a subagent call at the subagent step under the subagent, and keeps every cost reading with its time and session', () => {
    const cost = (amount: number) => ({ amount, currency: 'USD' });
    const builder = read(
      event('context.changed', { used: 10, size: 200, cost: cost(0.1) }),
      event('child.changed', { child: 'child_1', title: 'Explore' }),
      event('tool.changed', {
        session: 'child_1',
        id: 't1',
        name: 'Read',
        title: 'Read a.ts',
        status: 'failed',
      }),
      event('context.changed', {
        session: 'child_1',
        used: 5,
        size: 200,
        cost: cost(0.02),
      }),
      event('context.changed', { used: 20, size: 200 }),
    );
    const { steps, calls, spending } = builder.trail();

    expect(steps).toBe(1);
    expect(
      calls.map((each) => [each.step, each.subagentId, each.tool, each.ending]),
    ).toEqual([[0, 'child_1', 'Read', 'failed']]);
    expect(spending).toEqual([
      { at: clock(0), session: 'session_1', subagentId: null, cost: cost(0.1) },
      {
        at: clock(3),
        session: 'child_1',
        subagentId: 'child_1',
        cost: cost(0.02),
      },
      { at: clock(4), session: 'session_1', subagentId: null, cost: null },
    ]);
  });

  it('cuts the input and output of a call to their head', () => {
    const builder = read(
      tool({
        id: 't1',
        title: 'a',
        status: 'failed',
        input: 'x'.repeat(5_000),
      }),
    );

    expect(builder.trail().calls[0]?.input).toHaveLength(2_000);
    expect(builder.trail().calls[0]?.inputCut).toBe(true);
  });

  it('keeps the head and the tail of a long output on whole lines, so the error at its end survives', () => {
    const passing = Array.from(
      { length: 300 },
      (_, index) => ` ✓ src/case-${index}.test.ts (3 tests) 12ms`,
    );
    const error = 'AssertionError: expected 2 to be 3';
    const printedOutput = [
      ...passing,
      ` FAIL  src/sum.test.ts > adds`,
      error,
    ].join('\n');
    const finished = read(
      tool({ id: 't1', title: 'npm test', status: 'failed' }),
      printed('t1', printedOutput),
    );
    const returned = read(
      tool({
        id: 't1',
        title: 'npm test',
        status: 'failed',
        output: printedOutput,
      }),
    );

    expect(printedOutput.length).toBeGreaterThan(4_000);
    for (const builder of [finished, returned]) {
      const output = builder.trail().calls[0]?.output;
      const head = output?.head.split('\n') ?? [];
      const tail = output?.tail.split('\n') ?? [];

      expect(
        (output?.head.length ?? 0) + (output?.tail.length ?? 0),
      ).toBeLessThanOrEqual(2_000);
      expect(tail[tail.length - 1]).toBe(error);
      expect(tail[tail.length - 2]).toBe(' FAIL  src/sum.test.ts > adds');
      expect(head[0]).toBe(passing[0]);
      expect(
        [...head, ...tail].filter(
          (line) =>
            !passing.includes(line) &&
            line !== ' FAIL  src/sum.test.ts > adds' &&
            line !== error,
        ),
      ).toEqual([]);
      expect(head.length + tail.length + (output?.omittedLines ?? 0)).toBe(
        passing.length + 2,
      );
    }
  });

  it('keeps the failure lines of the whole output, also the ones its cut leaves out', () => {
    const passing = (from: number) =>
      Array.from(
        { length: 150 },
        (_, index) => `PASS src/case-${from + index}.test.js`,
      );
    const printedOutput = [
      ...passing(0),
      'FAIL src/sum.test.js',
      '  ● sum › adds',
      ...passing(150),
      'Tests:       1 failed, 300 passed, 301 total',
    ].join('\n');
    const [call] = read(
      tool({ id: 't1', title: 'npm test', status: 'failed' }),
      printed('t1', printedOutput),
    ).trail().calls;

    expect(`${call.output?.head}\n${call.output?.tail}`).not.toContain(
      '● sum › adds',
    );
    expect(call.output?.failureLines).toEqual([
      'FAIL src/sum.test.js',
      '  ● sum › adds',
      'Tests:       1 failed, 300 passed, 301 total',
    ]);
  });
});
