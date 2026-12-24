import { ExpressionChecks } from '@integrations/infrastructure/integrations/expression-checks';
import {
  EXPRESSION_POSITIONS,
  positionAt,
} from '@integrations/infrastructure/integrations/expression-positions';
import { compileIntegration } from '@integrations/infrastructure/integrations/integration.compile';
import {
  isExpression,
  written,
} from '@integrations/infrastructure/integrations/integration.schema';
import { PIECE } from '@integrations/infrastructure/integrations/templating';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { describe, expect, it } from 'vitest';

const expressions = new CelExpressionEngine();
const checks = new ExpressionChecks(expressions);

const e = (source: string) => `\${{ ${source} }}`;

const LINEAR = {
  integration: 'linear',
  webhook: {
    verify: { hmac: { secret: 'secret.LINEAR_SIGNING', header: 'signature' } },
    events: [
      {
        when: e('body.type == "Issue"'),
        raise: {
          happening: 'linear.issue.completed',
          marks: [{ kind: 'linear.issue', value: e('body.data.identifier') }],
        },
      },
      {
        forEach: e('body.issues'),
        when: e('item.done'),
        lookup: {
          request: { url: `https://api.linear.app/issues/${e('item.id')}` },
          capture: { issue: e('response.issue'), body: e('response.body') },
        },
        raise: {
          happening: 'linear.issue.closed',
          message: e('issue.title'),
          marks: [{ kind: 'linear.issue', value: e('issue.id') }],
        },
      },
    ],
  },
  actions: {
    comment: {
      request: {
        url: 'https://api.linear.app/graphql',
        body: { query: e('inputs.issue'), urgent: e('inputs.urgent') },
      },
    },
    note: { request: { url: 'https://api.linear.app/graphql' } },
  },
  tools: {
    comment: {
      description: 'Comment on an issue',
      action: 'comment',
      inputs: { issue: { type: 'string' }, urgent: { type: 'boolean' } },
    },
  },
  on: {
    'task.opened': [
      {
        action: 'note',
        to: { thread: e('task.marks["slack.thread"] + ask.bdoy') },
      },
    ],
  },
};

const HINTED = {
  ...LINEAR,
  types: { Issue: { identifier: 'string', title: 'string' } },
  webhook: {
    ...LINEAR.webhook,
    shape: { type: 'string', data: 'Issue' },
    events: [
      {
        when: e('body.type == "Issue"'),
        raise: {
          happening: 'linear.issue.completed',
          marks: [{ kind: 'linear.issue', value: e('body.data.identifer') }],
        },
      },
    ],
  },
};

const placesOf = (definition: unknown) => {
  const compiled = compileIntegration(definition, expressions);

  if (!compiled.ok) {
    throw new Error(compiled.problems.map((each) => each.reason).join('\n'));
  }

  return compiled;
};

const answer = (position: string, expression: string, definition: unknown) =>
  checks.check(present(FieldPath.parsed(position)), expression, definition);

const checked = (
  position: string,
  expression: string,
  definition: unknown = LINEAR,
) => {
  const answered = answer(position, expression, definition);

  if (answered.outcome !== 'checked') {
    throw new Error(JSON.stringify(answered));
  }

  return answered.check;
};

const problemsOf = (
  position: string,
  expression: string,
  definition: unknown = LINEAR,
) => {
  const answered = answer(position, expression, definition);

  return answered.outcome === 'invalid'
    ? answered.problems.map((each) => ({
        at: each.field.rendered,
        reason: each.reason,
      }))
    : [];
};

const outcomeOf = (position: string) =>
  answer(position, 'true', LINEAR).outcome;

const WHEN = 'integration.webhook.events[0].when';
const WALKING = 'integration.webhook.events[1].when';
const THREAD = 'integration.on["task.opened"][0].to.thread';

describe('checking an expression where a definition contains it', () => {
  it('answers the type a sound one evaluates to', () => {
    expect(checked(WHEN, 'body.type == "Issue"')).toEqual({
      type: 'bool',
      errors: [],
      warnings: [],
    });
  });

  it('rejects a when that does not return a bool', () => {
    expect(checked(WHEN, ' "Issue" ').errors).toEqual([
      {
        message: 'must return a bool, not a string',
        span: { start: 1, end: 8 },
        suggestion: null,
      },
    ]);
  });

  it('points at a misspelt field and suggests the one meant', () => {
    expect(checked(THREAD, 'ask.bdoy').errors).toEqual([
      {
        message: 'No such key: bdoy',
        span: { start: 4, end: 8 },
        suggestion: 'ask.body',
      },
    ]);
  });

  it('checks a binding against what its event gives', () => {
    const noticed = {
      ...LINEAR,
      on: {
        'notice.raised': [{ action: 'note', to: { channel: e('"C1"') } }],
      },
    };
    const channel = 'integration.on["notice.raised"][0].to.channel';

    expect(checked(channel, 'notice.headline', noticed).errors).toEqual([]);
    expect(checked(channel, 'task.title', noticed).errors).toEqual([
      {
        message: 'Unknown variable: task. A notice event has no such variable',
        span: expect.anything() as unknown,
        suggestion: null,
      },
    ]);
  });

  it('provides item only to an event that walks a list', () => {
    expect(checked(WALKING, 'item.done').errors).toEqual([]);
    expect(checked(WHEN, 'item.done').errors[0]?.message).toBe(
      'Unknown variable: item',
    );
    expect(
      checked('integration.webhook.events[1].forEach', 'item').errors[0]
        ?.message,
    ).toBe('Unknown variable: item');
  });

  it('provides a raise with what its lookup captured', () => {
    expect(
      checked('integration.webhook.events[1].raise.message', 'issue.title')
        .errors,
    ).toEqual([]);
  });

  it('provides an action with the inputs of the tools that do it, as their types', () => {
    const position = 'integration.actions.comment.request.body.urgent';

    expect(checked(position, 'inputs.urgent')).toMatchObject({
      type: 'bool',
      errors: [],
    });
    expect(checked(position, 'inputs.isue').errors[0]?.suggestion).toBe(
      'inputs.issue',
    );
  });

  it('lets no expression read a secret, not even a request’s', () => {
    expect(
      checked('integration.actions.comment.request.body.query', 'secret.KEY')
        .errors[0]?.message,
    ).toBe('Unknown variable: secret');
    expect(
      EXPRESSION_POSITIONS.filter((each) => 'secret' in each.scope.declared),
    ).toEqual([]);
  });

  it('reads the type hints the definition declares', () => {
    const position = 'integration.webhook.events[0].raise.marks[0].value';

    expect(checked(position, 'body.data.identifer', HINTED).errors).toEqual([
      expect.objectContaining({ suggestion: 'body.data.identifier' }),
    ]);
    expect(checked(position, 'body.data.identifer').errors).toEqual([]);
  });

  it('warns where a capture shadows a name Spotlight provides', () => {
    expect(
      checked('integration.webhook.events[1].raise.message', 'issue.title')
        .warnings,
    ).toEqual([
      {
        position: positionAt(
          present(FieldPath.parsed('webhook.events[1].lookup.capture.body')),
        ),
        message: 'shadows the built-in body',
      },
    ]);
  });
});

describe('a definition that is not valid', () => {
  it('is rejected with every error it contains, where it contains it', () => {
    expect(
      problemsOf(WHEN, 'true', {
        ...LINEAR,
        webhook: {
          ...LINEAR.webhook,
          events: [
            { ...LINEAR.webhook.events[0], raise: { happening: 'Not A Name' } },
          ],
        },
        actions: {
          ...LINEAR.actions,
          broken: { request: { method: 'FETCH' } },
        },
      }),
    ).toEqual([
      {
        at: 'webhook.events[0].raise.happening',
        reason: 'names its integration first, as in slack.app_mention',
      },
      {
        at: 'actions.broken.request.method',
        reason: expect.any(String) as unknown,
      },
      {
        at: 'actions.broken.request.url',
        reason: expect.any(String) as unknown,
      },
    ]);
  });

  it('is rejected where the definition compiles but not whole', () => {
    expect(
      problemsOf(THREAD, 'ask.body', {
        ...LINEAR,
        on: {
          'task.opened': [
            { ...LINEAR.on['task.opened'][0], action: 'missing' },
          ],
        },
      }).map((each) => each.at),
    ).toEqual(['on["task.opened"][0].action']);
  });

  it('is still checked where it only warns', () => {
    expect(checked(THREAD, 'ask.body').errors).toEqual([]);
  });

  it('rejects something that is not a definition at all', () => {
    expect(problemsOf(WHEN, 'true', 'linear').map((each) => each.at)).toEqual([
      '',
    ]);
  });
});

describe('a position that names no expression', () => {
  it('is rejected where the definition contains none there', () => {
    for (const position of [
      'integration.webhook.events[0].raise.happening',
      'integration.webhook.events[7].when',
      'integration.webhook.events[*].when',
    ]) {
      expect(outcomeOf(position)).toBe('no-expression-there');
    }
  });

  it('is rejected where it is not an integration’s', () => {
    expect(outcomeOf('line.stations[0].check')).toBe('no-such-resource');
    expect(outcomeOf('integration')).toBe('no-such-resource');
  });
});

describe('the check and the compiler', () => {
  const doubted = (message: string, suggestion: string | null) =>
    nonEmpty(suggestion)
      ? `does not check: ${message}. Did you mean ${suggestion}?`
      : `does not check: ${message}`;

  const valueAt = (raw: unknown, field: FieldPath): unknown =>
    field.segments.reduce<unknown>(
      (within, segment) =>
        within === undefined || within === null
          ? undefined
          : Reflect.get(Object(within), segment),
      raw,
    );

  const piecesOf = (value: string): string[] =>
    isExpression(value)
      ? [written(value)]
      : [...value.matchAll(PIECE)].map((found) =>
          (itemAt(found, 1) ?? '').trim(),
        );

  it.each([
    ['a plain definition', LINEAR],
    ['a hinted definition', HINTED],
  ])('return the same result for every expression in %s', (_, definition) => {
    const compiled = placesOf(definition);
    const warnings = compiled.warnings;
    const results = new Map<string, string[]>();
    const shadowed = new Set<string>();

    for (const place of compiled.places.values()) {
      const value = valueAt(definition, place.field);

      if (typeof value !== 'string') {
        throw new Error('expected text at a compiled place');
      }

      for (const piece of piecesOf(value)) {
        const check = checked(
          positionAt(place.field).rendered,
          piece,
          definition,
        );
        const key = place.field.rendered;

        results.set(key, [
          ...(results.get(key) ?? []),
          ...check.errors.map((each) => doubted(each.message, each.suggestion)),
        ]);

        for (const warning of check.warnings) {
          shadowed.add(`${warning.position.rendered}: ${warning.message}`);
        }
      }
    }

    const compiler = new Map<string, string[]>();
    for (const warning of warnings.filter((each) =>
      each.reason.startsWith('does not check'),
    )) {
      const key = warning.field.rendered;
      compiler.set(key, [...(compiler.get(key) ?? []), warning.reason]);
    }

    expect(compiler.size).toBeGreaterThan(0);
    expect(new Map([...results].filter(([, each]) => each.length > 0))).toEqual(
      compiler,
    );
    expect(shadowed).toEqual(
      new Set(
        warnings
          .filter((each) => each.reason.startsWith('shadows'))
          .map((each) => `${positionAt(each.field).rendered}: ${each.reason}`),
      ),
    );
  });
});

describe('the positions an expression is written at', () => {
  const listed = (written: string) =>
    checks.positions().find((each) => each.position.rendered === written);

  it('names the variables of each, what it returns and the variables that the definition adds', () => {
    expect(listed('integration.webhook.events[*].when')).toEqual({
      position: expect.anything() as unknown,
      returns: 'bool',
      addedVariables: ['item', 'lookup'],
      variables: [
        { name: 'body', type: 'dyn', fields: [] },
        { name: 'headers', type: 'dyn', fields: [] },
        { name: 'raw', type: 'string', fields: [] },
      ],
      calls: [],
    });
  });

  it('names what can call the expression, and what each caller gives', () => {
    expect(listed('integration.on[*][*].to[*]')?.calls).toEqual([
      { by: 'task', variables: ['ask', 'task'] },
      { by: 'chat', variables: ['chat', 'reply'] },
      { by: 'inbox-request', variables: ['request', 'task'] },
      { by: 'notice', variables: ['notice'] },
    ]);
    expect(listed('integration.actions[*].request.body')?.calls).toEqual([
      { by: 'task', variables: ['ask', 'task', 'target', 'uploaded'] },
      { by: 'chat', variables: ['chat', 'reply', 'target', 'uploaded'] },
      {
        by: 'inbox-request',
        variables: ['request', 'task', 'target', 'uploaded'],
      },
      { by: 'notice', variables: ['notice', 'target', 'uploaded'] },
      { by: 'tool', variables: ['inputs', 'task'] },
      { by: 'lookup', variables: ['inputs'] },
      { by: 'schedule', variables: [] },
    ]);
    expect(
      listed('integration.on[*][*].mark[*].value')?.calls.map(({ by }) => by),
    ).toEqual(['task', 'inbox-request']);
    expect(listed('integration.tools[*].output')?.calls).toEqual([
      { by: 'tool', variables: ['inputs', 'task'] },
      { by: 'lookup', variables: ['inputs'] },
    ]);
    expect(listed('integration.tools[*].idempotency')?.calls).toEqual([
      { by: 'tool', variables: ['inputs', 'task'] },
    ]);
    expect(listed('integration.tools[*].inputs[*].default')?.calls).toEqual([]);
  });

  it('lists only the variables that a caller of the position gives', () => {
    const names = (written: string) =>
      listed(written)?.variables.map(({ name }) => name);

    expect(names('integration.tools[*].output')).toEqual([
      'capture',
      'connection',
      'response',
      'status',
      'task',
    ]);
    expect(names('integration.actions[*].uploads.each')).toEqual([
      'ask',
      'target',
      'task',
    ]);
    expect(names('integration.on[*][*].mark[*].value')).toEqual([
      'ask',
      'capture',
      'connection',
      'request',
      'response',
      'target',
      'task',
      'uploaded',
    ]);
  });

  it('describes the fields Spotlight shapes', () => {
    expect(
      listed('integration.on[*][*].to[*]')?.variables.find(
        (each) => each.name === 'ask',
      ),
    ).toEqual({
      name: 'ask',
      type: 'object',
      fields: [
        { name: 'attachments', type: 'list', fields: [] },
        { name: 'body', type: 'string', fields: [] },
        { name: 'link', type: 'dyn', fields: [] },
        { name: 'station', type: 'string', fields: [] },
      ],
    });
  });

  it('builds a position’s scope once, however often it is checked', () => {
    const position = firstOf(EXPRESSION_POSITIONS);

    expect(position?.seenByAll({})).toBe(position?.scope);
  });

  it('gives every check of one caller the same scope', () => {
    const posted = EXPRESSION_POSITIONS.find(
      (each) =>
        each.position.rendered === 'integration.actions[*].request.body',
    );
    const first = firstOf(posted?.seen({ calls: ['notice'] }) ?? []);
    const again = firstOf(posted?.seen({ calls: ['notice'] }) ?? []);

    expect(first?.scope.names).toEqual([
      'connection',
      'notice',
      'target',
      'uploaded',
    ]);
    expect(again?.scope).toBe(first?.scope);
  });

  describe('against every expression an integration can contain', () => {
    const NOPE = e('nope');
    const FRESH = { at: NOPE, within: '300s' };
    const INJECTS = { secrets: ['secret.KITCHEN_KEY'] };
    const VERIFIES = [
      { hmac: { secret: 'secret.SIGNING', signed: NOPE, freshness: FRESH } },
      {
        asymmetric: {
          algorithm: 'ed25519',
          key: NOPE,
          signed: NOPE,
          freshness: FRESH,
        },
      },
    ];

    const request = {
      url: NOPE,
      query: { k: NOPE },
      headers: { k: NOPE },
      body: NOPE,
      auth: INJECTS,
      expect: { success: NOPE },
      capture: { k: NOPE },
    };

    const event = (happening: string) => ({
      forEach: NOPE,
      when: NOPE,
      lookup: { request, capture: { k: NOPE } },
      raise: {
        happening,
        message: NOPE,
        author: { email: NOPE },
        opens: {
          lineRole: 'core',
          title: NOPE,
          description: NOPE,
          assignBy: { email: NOPE },
        },
        continuesChat: NOPE,
        branch: NOPE,
        marks: [{ kind: 'kitchen.mark', value: NOPE }],
        attachments: {
          each: NOPE,
          name: NOPE,
          type: NOPE,
          size: NOPE,
          fetch: request,
        },
      },
    });

    const chatting = (happening: string) => ({
      when: NOPE,
      lookup: { call: 'clef.decide', with: { text: NOPE } },
      raise: {
        happening,
        message: NOPE,
        opens: { chat: { by: { email: NOPE } } },
        marks: [{ kind: 'kitchen.thread', value: NOPE }],
      },
    });

    const verifying = (verify: object) => ({
      integration: 'kitchen',
      connection: {
        oauth2: {
          authorize: 'https://kitchen.example.com/authorize',
          token: 'https://kitchen.example.com/token',
          identity: NOPE,
        },
      },
      webhook: {
        verify,
        respond: { when: NOPE, body: NOPE },
        ignoreWhen: NOPE,
        route: { by: NOPE },
        delivery: NOPE,
        events: [event('kitchen.hooked'), chatting('kitchen.mentioned')],
      },
      poll: {
        every: '60s',
        request,
        cursor: NOPE,
        events: [event('kitchen.polled'), chatting('kitchen.answered')],
      },
      actions: {
        k: {
          request,
          usage: {
            inputTokens: NOPE,
            outputTokens: NOPE,
            cost: NOPE,
            currency: NOPE,
            model: NOPE,
          },
        },
        u: {
          uploads: {
            each: NOPE,
            prepare: request,
            send: { ...request, body: undefined },
            complete: request,
            ready: { ...request, attempts: 3 },
          },
          request,
        },
      },
      tools: {
        k: {
          action: 'k',
          description: 'Everything at once',
          inputs: { k: { default: NOPE } },
          output: NOPE,
          idempotency: NOPE,
        },
      },
      on: {
        'task.opened': [
          {
            action: 'k',
            to: { k: NOPE },
            mark: [{ kind: 'kitchen.mark', value: NOPE }],
          },
        ],
      },
    });

    const covered = new Set(
      VERIFIES.flatMap((verify) => [
        ...placesOf(verifying(verify)).places.values(),
      ]).map((place) => place.position.position.rendered),
    );

    it('lists every position an integration has an expression at, and no other', () => {
      expect(covered).toEqual(
        new Set(EXPRESSION_POSITIONS.map((each) => each.position.rendered)),
      );
    });
  });
});
