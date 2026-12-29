import type { HookEventInstance } from '@integrations/application/ports/hook-runtime.port';
import { taskViewOf } from '@integrations/application/ports/tasks-for-hooks.fake-spec';
import { HookDefinitionId } from '@integrations/domain/value-objects/hook-definition-id.vo';
import {
  pullRequestOpening,
  runStarting,
  usedTool,
  usingTool,
} from '@integrations/domain/value-objects/hook-event-facts.fake-spec';
import type { HookEventName } from '@integrations/domain/value-objects/hook-event.vo';
import { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import { HookOccurrenceKey } from '@integrations/domain/value-objects/hook-occurrence-key.vo';
import { HookStepName } from '@integrations/domain/value-objects/hook-step-name.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import { CompiledHookRuntime } from '@integrations/infrastructure/hooks/hook.runtime';
import type {
  DrizzleHookDefinitionsReader,
  StoredHookDefinition,
} from '@integrations/infrastructure/persistence/drizzle/readers/hook-definitions.reader';
import { teams } from '@integrations/integrations.resources.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import {
  ANY_LINES,
  LINE_OF_WORDS,
  LONG_LINE,
} from '@platform/expressions/long-evaluation.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-09-26T10:00:00.000Z');

const TEAM = TeamId.of('team_1');

const DOCUMENT = {
  key: 'grafana-reads',
  on: 'tool.used',
  match: { tools: ['grafana.search'] },
  when: "event.inputs.query == 'cpu'",
  steps: [
    {
      name: 'notify',
      call: 'slack.post-message',
      // oxlint-disable-next-line no-template-curly-in-string -- how a hook expression is written
      with: { channel: 'C1', text: 'Searched ${{ event.inputs.query }}' },
    },
    {
      name: 'audit',
      request: { url: 'https://audit.example.com/' },
    },
    {
      name: 'labelled',
      request: {
        // oxlint-disable-next-line no-template-curly-in-string -- how a hook expression is written
        url: 'https://audit.example.com/${{ event.tool }}',
        // oxlint-disable-next-line no-template-curly-in-string -- how a hook expression is written
        headers: { 'X-Said': '${{ step.notify.status }}' },
        // oxlint-disable-next-line no-template-curly-in-string -- how a hook expression is written
        body: '${{ {"query": event.inputs.query} }}',
        from: 'network',
        runners: ['vpc-internal'],
      },
    },
    {
      name: 'unwritten',
      // oxlint-disable-next-line no-template-curly-in-string -- how a hook expression is written
      request: { url: '${{ event.inputs.missing.deeper }}' },
    },
  ],
  signing: { secretVersion: 1 },
  timeoutSeconds: 2,
};

const INSTANCE: HookEventInstance = {
  on: 'tool.used',
  occurrence: HookOccurrenceKey.of('occurrence_1'),
  firing: null,
  run: null,
  at: NOW,
  event: usedTool('grafana.search', { inputs: { query: 'cpu' } }),
  task: taskViewOf({ title: 'Look at CPU' }),
};

const setUp = (document: Record<string, unknown> = DOCUMENT) => {
  const definition: StoredHookDefinition = {
    id: HookDefinitionId.of('hook_1'),
    key: HookKey.of('grafana-reads'),
    teamId: TEAM,
    document,
    blocks: document.failure === 'block',
    version: 1,
  };
  const hooks = {
    listening: vi.fn(async (_team: TeamId, on: string) =>
      on === document.on ? [definition] : [],
    ),
    withId: vi.fn(async () => definition),
  };
  let ids = 0;
  const directory = teams();

  return {
    directory,
    hooks,
    hooked: new CompiledHookRuntime(
      partial<DrizzleHookDefinitionsReader>(hooks),
      new CelExpressionEngine(),
      { generate: () => `planned_${++ids}` },
      directory,
    ),
  };
};

const listened = async (
  hooked: CompiledHookRuntime,
  on: HookEventName = 'tool.used',
) => {
  const hook = firstOf(await hooked.listening(TEAM, on));

  if (!hook) throw new Error('no hook listens');

  return hook;
};

const WIDE = Object.fromEntries(
  Array.from({ length: 600 }, (_, at) => [`key${at}`, at]),
);

describe('CompiledHookRuntime', () => {
  it('gives a hook its address in its condition, its steps and as planned', async () => {
    const reading = {
      ...DOCUMENT,
      when: "hook.address == 'core/grafana-reads'",
      steps: [
        {
          name: 'notify',
          request: { url: `https://a.example.com/\${{ hook.address }}` },
        },
      ],
    };
    const { hooked, directory } = setUp(reading);
    const hook = await listened(hooked);
    const both = await hooked.listening(TEAM, 'tool.used', [
      {
        key: HookKey.of('other'),
        definition: {
          ...reading,
          key: 'other',
          when: "hook.address == 'core/other'",
        },
      },
    ]);

    expect(hooked.condition(hook, INSTANCE)).toBe('holds');
    expect(
      hooked.written(hook, HookStepName.of('notify'), INSTANCE, []),
    ).toMatchObject({
      url: new URL('https://a.example.com/core/grafana-reads'),
    });
    expect(
      both.map((each) => [each.key.value, hooked.condition(each, INSTANCE)]),
    ).toEqual([
      ['grafana-reads', 'holds'],
      ['other', 'holds'],
    ]);
    await hooked.hook(hook.id);
    expect(directory.find).toHaveBeenCalledTimes(1);
  });

  it('gives each team and each planned hook its own address', async () => {
    const other = TeamId.of('team_2');
    const { hooked, hooks, directory } = setUp();
    const keyed = (key: string, address: string) => ({
      ...DOCUMENT,
      key,
      when: `hook.address == '${address}'`,
    });
    vi.mocked(directory.find).mockImplementation(async (teamId) => ({
      id: teamId,
      workspaceId: WorkspaceId.of('ws_1'),
      key: teamId.equals(TEAM) ? 'core' : 'data',
      name: 'Either',
      members: [],
    }));
    hooks.listening.mockImplementation(async (teamId) => [
      {
        id: HookDefinitionId.of(`hook_of_${teamId.value}`),
        key: HookKey.of('live'),
        teamId,
        document: keyed(
          'live',
          teamId.equals(TEAM) ? 'core/live' : 'data/live',
        ),
        blocks: false,
        version: 1,
      },
    ]);

    for (const [teamId, team] of [
      [TEAM, 'core'],
      [other, 'data'],
    ] as const) {
      const listening = await hooked.listening(teamId, 'tool.used', [
        {
          key: HookKey.of('first'),
          definition: keyed('first', `${team}/first`),
        },
        {
          key: HookKey.of('second'),
          definition: keyed('second', `${team}/second`),
        },
      ]);

      expect(
        listening.map((each) => [
          each.key.value,
          hooked.condition(each, INSTANCE),
        ]),
      ).toEqual([
        ['first', 'holds'],
        ['live', 'holds'],
        ['second', 'holds'],
      ]);
    }
  });

  it('cannot write an address of more than 8,192 characters', async () => {
    const writing = async (length: number, filling = 'x') => {
      const { hooked } = setUp({
        ...DOCUMENT,
        steps: [
          {
            name: 'far',
            request: { url: 'https://a.example.com/'.padEnd(length, filling) },
          },
        ],
      });

      return hooked.written(
        await listened(hooked),
        HookStepName.of('far'),
        INSTANCE,
        [],
      );
    };

    expect(await writing(8_192)).toMatchObject({ kind: 'request' });
    for (const tooLong of [writing(8_193), writing(3_000, 'é')]) {
      expect(await tooLong).toMatchObject({
        kind: 'unwritable',
        failure: {
          reason:
            'could not be written: its address, once encoded, has more than 8192 characters',
        },
      });
    }
  });

  it('reads no team where no hook listens', async () => {
    const { hooked, directory } = setUp();

    expect(await hooked.listening(TEAM, 'task.moved')).toEqual([]);
    expect(directory.find).not.toHaveBeenCalled();
  });

  it('lists the hooks of a team that listen to an event, compiled once per version', async () => {
    const { hooked } = setUp();

    const hook = await listened(hooked);

    expect(hook.id).toEqual(HookDefinitionId.of('hook_1'));
    expect(hook.key).toEqual(HookKey.of('grafana-reads'));
    expect(hook.written?.steps.map((step) => step.name.value)).toEqual([
      'notify',
      'audit',
      'labelled',
      'unwritten',
    ]);
    expect(await hooked.listening(TEAM, 'run.ended')).toEqual([]);
    expect(await listened(hooked)).toBe(hook);
  });

  it('lists a plan’s hooks in place of the live ones with their keys, with the ones it adds and without the ones it removes', async () => {
    const { hooked } = setUp();
    const extract = {
      key: 'extract',
      on: 'tool.used',
      steps: [{ name: 'read', call: 'clairic.extract', with: {} }],
    };

    const replaced = await hooked.listening(TEAM, 'tool.used', [
      {
        key: HookKey.of('grafana-reads'),
        definition: { ...extract, key: 'grafana-reads' },
      },
      { key: HookKey.of('extract'), definition: extract },
      {
        key: HookKey.of('elsewhere'),
        definition: { ...extract, key: 'elsewhere', on: 'run.starting' },
      },
    ]);

    expect(
      replaced.map((hook) => [
        hook.key.value,
        hook.id.value,
        hook.written?.steps.map((step) => step.name.value),
      ]),
    ).toEqual([
      ['extract', 'planned_2', ['read']],
      ['grafana-reads', 'planned_1', ['read']],
    ]);
    expect(
      await hooked.listening(TEAM, 'tool.used', [
        { key: HookKey.of('grafana-reads'), definition: null },
      ]),
    ).toEqual([]);
  });

  it('lists a planned hook that no longer compiles as broken, so it never blocks', async () => {
    const { hooked } = setUp();

    const [broken] = await hooked.listening(TEAM, 'run.starting', [
      {
        key: HookKey.of('extract'),
        definition: { key: 'extract', on: 'run.starting', steps: 'none' },
      },
    ]);

    expect(broken).toMatchObject({ blocks: false, written: null });
    expect(broken.broken).toContain('steps');
  });

  it.each([
    // The parts that read no path say false.
    [
      "event.pullRequest == '' && event.changed.exists(path, path == 'a')",
      true,
    ],
    [
      "event.changed.exists(path, path == 'a') && event.pullRequest == ''",
      true,
    ],
    ["event.pullRequest == '' && (event.changed.size() > 9 || true)", true],
    [
      "(event.pullRequest == '' || event.title == 'x') && 'a' in event.changed",
      true,
    ],
    [
      "(event.pullRequest == '' && 'a' in event.changed) || (event.title == 'x' && 'b' in event.changed)",
      true,
    ],
    // Another path could make these hold.
    ["event.pullRequest != '' && 'a' in event.changed", false],
    ["event.pullRequest == '' || 'a' in event.changed", false],
    ["!(event.pullRequest == '') && 'a' in event.changed", false],
    ["event.pullRequest == '' ? false : 'a' in event.changed", false],
    ["event.changedComplete && 'a' in event.changed", false],
    ["!event.changedComplete || 'a' in event.changed", false],
    ["event['changed'].size() > 9 && 'a' in event.changed", false],
    ["event.title.matches('(') && 'a' in event.changed", false],
    // The library writes the first part out as another one, so nothing is known of it.
    ["event.changed.size() - (2 - 1) == 1 && event.pullRequest != ''", false],
    // It reads no path at all, so nothing is missing.
    ["event.pullRequest == ''", false],
  ])('knows whether %s is false for any paths', async (when, isFalse) => {
    const { hooked } = setUp({
      ...DOCUMENT,
      on: 'pull-request.opening',
      match: {},
      when,
      steps: [{ name: 'ask', request: { url: 'https://a.example.com' } }],
    });
    const hook = await listened(hooked, 'pull-request.opening');

    expect(hook.broken).toBeNull();
    expect(
      hooked.isFalseForAnyPaths(hook, {
        ...INSTANCE,
        on: 'pull-request.opening',
        event: pullRequestOpening(
          ['src/a.ts'],
          'acme/web',
          false,
          'https://github.com/acme/web/pull/7',
        ),
      }),
    ).toBe(isFalse);
  });

  it('names the hooks that listen with their versions, so an answer they gave ends when one changes', async () => {
    const { hooked, hooks } = setUp();
    const hook = await hooks.withId();

    await expect(hooked.revisionOf(TEAM, 'tool.used')).resolves.toBe(
      'hook_1@1',
    );
    await expect(hooked.revisionOf(TEAM, 'run.ended')).resolves.toBeNull();

    hooks.listening.mockResolvedValueOnce([
      { ...hook, version: 2 },
      { ...hook, id: HookDefinitionId.of('hook_2') },
    ]);
    await expect(hooked.revisionOf(TEAM, 'tool.used')).resolves.toBe(
      'hook_1@2 hook_2@1',
    );
  });

  it('finds a hook by its id', async () => {
    const { hooked, hooks } = setUp();

    await expect(
      hooked.hook(HookDefinitionId.of('hook_1')),
    ).resolves.toMatchObject({ key: HookKey.of('grafana-reads') });
    expect(hooks.withId).toHaveBeenCalledWith(HookDefinitionId.of('hook_1'));
  });

  it('finds a broken hook without asking for its team', async () => {
    const { hooked, directory } = setUp({ ...DOCUMENT, steps: 'none' });

    await expect(
      hooked.hook(HookDefinitionId.of('hook_1')),
    ).resolves.toMatchObject({ written: null });
    expect(directory.find).not.toHaveBeenCalled();
  });

  it('holds when the when it was written with holds', async () => {
    const { hooked } = setUp();
    const hook = await listened(hooked);

    expect(hooked.condition(hook, INSTANCE)).toBe('holds');
    expect(
      hooked.condition(hook, {
        ...INSTANCE,
        event: usedTool('grafana.search', { inputs: { query: 'memory' } }),
      }),
    ).toBe('does-not-hold');
  });

  it('tells a condition that took too long from one that does not hold or fails', async () => {
    const slow = setUp({
      ...DOCUMENT,
      when: `event.inputs.query.matches('${LINE_OF_WORDS}')`,
    }).hooked;
    const failing = setUp({
      ...DOCUMENT,
      when: 'event.inputs.missing.deeper',
    }).hooked;

    expect(
      slow.condition(await listened(slow), {
        ...INSTANCE,
        event: usedTool('grafana.search', {
          inputs: { query: LONG_LINE },
        }),
      }),
    ).toEqual({ unanswered: 'took too long', code: 'timeout' });
    expect(failing.condition(await listened(failing), INSTANCE)).toBe('failed');
  });

  it('tells a condition that gives no bool, and can check first whether an input is there', async () => {
    const said = async (when: string) => {
      const { hooked } = setUp({ ...DOCUMENT, when });

      return hooked.condition(await listened(hooked), INSTANCE);
    };

    await expect(said('event.inputs.query')).resolves.toBe('neither');
    await expect(
      said('has(event.inputs.missing) && event.inputs.missing == "a"'),
    ).resolves.toBe('does-not-hold');
    await expect(said('has(event.inputs.query)')).resolves.toBe('holds');
  });

  it('says of a step that it took too long to write', async () => {
    const { hooked } = setUp({
      ...DOCUMENT,
      steps: [
        {
          name: 'notify',
          call: 'slack.post-message',
          with: {
            text: `\${{ event.inputs.query.matches('${LINE_OF_WORDS}') }}`,
          },
        },
      ],
    });
    const written = hooked.written(
      await listened(hooked),
      HookStepName.of('notify'),
      {
        ...INSTANCE,
        event: usedTool('grafana.search', {
          inputs: { query: LONG_LINE },
        }),
      },
      [],
    );

    expect(written.kind).toBe('unwritable');
    expect(written).toHaveProperty(
      'failure.reason',
      expect.stringContaining('took too long'),
    );
  });

  it('holds for a hook written without a when', async () => {
    const { when: _, ...unconditional } = DOCUMENT;
    const { hooked } = setUp(unconditional);

    expect(hooked.condition(await listened(hooked), INSTANCE)).toBe('holds');
  });

  it('writes out the tool a call step names and the inputs it writes', async () => {
    const { hooked } = setUp();

    expect(
      hooked.written(
        await listened(hooked),
        HookStepName.of('notify'),
        INSTANCE,
        [],
      ),
    ).toEqual({
      kind: 'call',
      name: HookStepName.of('notify'),
      tool: ToolName.of('slack.post-message'),
      with: { channel: 'C1', text: 'Searched cpu' },
    });
  });

  it('sends the event, task and run when a request writes no body', async () => {
    const { hooked } = setUp();

    const written = hooked.written(
      await listened(hooked),
      HookStepName.of('audit'),
      INSTANCE,
      [],
    );

    if (written.kind !== 'request') throw new Error('not a request');
    expect(written.url).toEqual(new URL('https://audit.example.com/'));
    expect(written.signing).toEqual({ kind: 'hmac' });
    expect(written.fromNetwork).toBe(false);
    expect(JSON.parse(written.body)).toMatchObject({
      hook: 'grafana-reads',
      on: 'tool.used',
      occurrence: 'occurrence_1',
      event: { tool: 'grafana.search', at: NOW.toISOString() },
      task: { id: 'task_1', line: 'delivery' },
      run: { id: 'run_1' },
    });
  });

  it('writes out a request’s url, headers and body from the event and earlier steps', async () => {
    const { hooked } = setUp();

    const written = hooked.written(
      await listened(hooked),
      HookStepName.of('labelled'),
      INSTANCE,
      [{ name: HookStepName.of('notify'), status: 'done', output: null }],
    );

    expect(written).toMatchObject({
      kind: 'request',
      url: new URL('https://audit.example.com/grafana.search'),
      headers: { 'x-said': 'done' },
      fromNetwork: true,
      placement: RunnerPlacement.of(['vpc-internal']),
    });
    if (written.kind !== 'request') throw new Error('not a request');
    expect(JSON.parse(written.body)).toEqual({ query: 'cpu' });
  });

  it('cannot write out a step whose expressions fail', async () => {
    const { hooked } = setUp();

    expect(
      hooked.written(
        await listened(hooked),
        HookStepName.of('unwritten'),
        INSTANCE,
        [],
      ),
    ).toMatchObject({
      kind: 'unwritable',
      name: HookStepName.of('unwritten'),
      failure: {
        code: 'unwritable',
        reason: expect.stringMatching(/^could not be written: /) as unknown,
      },
    });
  });

  it('cannot write out a step the hook no longer has', async () => {
    const { hooked } = setUp();

    expect(
      hooked.written(
        await listened(hooked),
        HookStepName.of('gone'),
        INSTANCE,
        [],
      ),
    ).toMatchObject({
      kind: 'unwritable',
      failure: { code: 'broken', reason: 'is no longer a step of the hook' },
    });
  });

  it('tells whether a hook that no longer reads as written blocks by what it was written with', async () => {
    const { hooked } = setUp({
      ...DOCUMENT,
      when: 'no.such.thing ==',
      failure: 'block',
    });
    const hook = await listened(hooked);

    expect(hook.broken).not.toBeNull();
    expect(hook.written).toBeNull();
    expect(hook.blocks).toBe(true);
    expect(hooked.condition(hook, INSTANCE)).toBe('does-not-hold');
    expect(
      hooked.written(hook, HookStepName.of('notify'), INSTANCE, []),
    ).toMatchObject({
      kind: 'unwritable',
      failure: { code: 'broken' },
    });
  });

  describe('writing the brief of a hook before a run starts', () => {
    const briefing = (brief?: string) => ({
      key: 'failing-test',
      on: 'run.starting',
      steps: [{ name: 'extract', call: 'models.extract' }],
      ...(brief === undefined ? {} : { brief }),
    });
    const starting: HookEventInstance = {
      ...INSTANCE,
      on: 'run.starting',
      event: runStarting(),
    };
    const extracted = (output: unknown) => [
      { name: HookStepName.of('extract'), status: 'done' as const, output },
    ];
    const briefed = async (brief: string | undefined, output: unknown) => {
      const { hooked } = setUp(briefing(brief));
      const hook = await hooked.hook(HookDefinitionId.of('hook_1'));

      if (!hook) throw new Error('no hook');

      return hooked.briefed(hook, starting, extracted(output));
    };

    it('writes the text with what the steps answered', async () => {
      await expect(
        briefed(
          // oxlint-disable-next-line no-template-curly-in-string -- how a hook expression is written
          'The failing test is ${{ step.extract.output.test }}: ${{ step.extract.output.error }}',
          { test: 'api.spec.ts', error: 'error at api.ts:12' },
        ),
      ).resolves.toEqual({
        kind: 'text',
        text: 'The failing test is api.spec.ts: error at api.ts:12',
      });
    });

    it('writes an answer that is not text as JSON', async () => {
      await expect(
        // oxlint-disable-next-line no-template-curly-in-string -- how a hook expression is written
        briefed('Found ${{ step.extract.output }}', { tests: ['a', 'b'] }),
      ).resolves.toEqual({ kind: 'text', text: 'Found {"tests":["a","b"]}' });
    });

    it('says why the text could not be written when a step answered nothing', async () => {
      await expect(
        // oxlint-disable-next-line no-template-curly-in-string -- how a hook expression is written
        briefed('The failing test is ${{ step.extract.output.test }}', null),
      ).resolves.toEqual({ kind: 'failed', because: 'No such key: test' });
    });

    it('writes nothing for a hook without a brief', async () => {
      await expect(briefed(undefined, null)).resolves.toBeNull();
    });
  });

  it('tells a condition that could not look at what came from one that does not hold', async () => {
    const asked = async (when: string, inputs: Record<string, unknown>) => {
      const { hooked } = setUp({ ...DOCUMENT, when });

      return hooked.condition(await listened(hooked), {
        ...INSTANCE,
        event: usedTool('grafana.search', { inputs }),
      });
    };

    await expect(
      asked(`event.inputs.query.matches('${ANY_LINES}done')`, {
        query: 'a'.repeat(8_000_000),
      }),
    ).resolves.toHaveProperty(
      'unanswered',
      // A busy machine can take too long before that.
      expect.stringMatching(/ran out of room on 8,000,000|took too long/),
    );
    await expect(
      asked('event.inputs.query.contains(event.inputs.other)', {
        query: 'a'.repeat(400_000),
        other: 'a'.repeat(200_000),
      }),
    ).resolves.toEqual({
      unanswered:
        'searches 400,000 characters for 200,000, which is more than it may',
      code: 'too-large',
    });
    await expect(
      asked('event.inputs.query == "a"', {
        query: Array.from({ length: 600 }, () => 'a'),
      }),
    ).resolves.toEqual({
      unanswered:
        'cannot be read, because the list event.inputs.query: has 600 items, and the most that can be read is 512',
      code: 'too-large',
    });
    await expect(
      asked('parseJson(event.inputs.query).exists(x, x == "a")', {
        query: JSON.stringify(Array.from({ length: 600 }, () => 'a')),
      }),
    ).resolves.toHaveProperty('code', 'too-large');
    await expect(
      asked('event.inputs.last == "a" && parseJson(event.inputs.json).last', {
        ...WIDE,
        last: 'a',
        json: JSON.stringify({ ...WIDE, last: true }),
      }),
    ).resolves.toBe('holds');
    await expect(
      asked("event.inputs.query.matches('(')", { query: 'a' }),
    ).resolves.toBe('failed');
  });

  it('says of a step that what came is too large to write it', async () => {
    const { when: _, ...unconditional } = DOCUMENT;
    const { hooked } = setUp(unconditional);

    expect(
      hooked.written(
        await listened(hooked),
        HookStepName.of('notify'),
        {
          ...INSTANCE,
          event: usedTool('grafana.search', {
            inputs: { query: Array.from({ length: 600 }, () => 'a') },
          }),
        },
        [],
      ),
    ).toMatchObject({
      kind: 'unwritable',
      failure: {
        reason: expect.stringContaining(
          'the list event.inputs.query: has 600 items',
        ) as unknown,
      },
    });
  });

  it('has no answer for a hook that blocks where a name came that it cannot read', async () => {
    const odd: Record<string, unknown> = {
      query: 'cpu',
      ['constructor']: { a: 1 },
    };
    const asked = async (when: string, inputs: Record<string, unknown>) => {
      const { hooked } = setUp({
        ...DOCUMENT,
        on: 'tool.using',
        failure: 'block',
        when,
      });

      return hooked.condition(await listened(hooked, 'tool.using'), {
        ...INSTANCE,
        on: 'tool.using',
        event: usingTool('grafana.search', inputs),
      });
    };
    const others = 'event.inputs.exists(name, name != "query")';
    const { hooked: after } = setUp({
      ...DOCUMENT,
      when: 'event.inputs.query == "cpu"',
    });

    await expect(asked(others, odd)).resolves.toEqual({
      unanswered:
        'cannot be read, because event.inputs: has the name constructor, which no expression can read',
      code: 'errored',
    });
    await expect(
      asked('size(parseJson(event.inputs.query)) > 1', {
        query: '{"a":1,"__proto__":{}}',
      }),
    ).resolves.toEqual({
      unanswered: expect.stringContaining('has the name __proto__') as unknown,
      code: 'errored',
    });
    await expect(asked(others, { query: 'cpu' })).resolves.toBe(
      'does-not-hold',
    );
    // A hook that does not block goes on with what it can read.
    expect(
      after.condition(await listened(after), {
        ...INSTANCE,
        event: usedTool('grafana.search', {
          inputs: odd,
        }),
      }),
    ).toBe('holds');
  });
});
