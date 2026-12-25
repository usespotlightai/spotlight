import {
  asJson,
  piecesIn,
  requiredBodyOf,
  requiredTextOf,
  requiredValueOf,
  type Structured,
  type Templated,
  textOf,
} from '@integrations/infrastructure/integrations/templating';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { ExpressionFailedError } from '@platform/expressions/expression.errors';
import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { describe, expect, it } from 'vitest';

const expressions = new CelExpressionEngine();
const compile = expressions.compile.bind(expressions);

const at = 'actions.post.request.body';
const templated = (...parts: (string | ReturnType<typeof compile>)[]) =>
  ({ parts }) satisfies Templated;

const against = { ask: { body: 'The queue is stuck.' }, task: { count: 3n } };

describe('the expressions written into a text', () => {
  it.each([
    ['plain', []],
    [`\${{a}}`, [[0, `\${{a}}`]]],
    [
      `x \${{ a }}y\${{b}}`,
      [
        [2, `\${{ a }}`],
        [11, `\${{b}}`],
      ],
    ],
    [`\${{ {"a": {}} }}`, [[0, `\${{ {"a": {}}`]]],
    [`\${{ a \${{ b }} }}`, [[0, `\${{ a \${{ b }}`]]],
    [`\${{}}}`, [[0, `\${{}}`]]],
    [`\${{}`, []],
    [`}} \${{ a\nb }} \${{ c`, [[3, `\${{ a\nb }}`]]],
  ])('are found in %s', (raw, pieces) => {
    expect(piecesIn(raw).map((each) => [each.at, each.written])).toEqual(
      pieces,
    );
  });

  it('are looked for without holding everything else up when none is closed', () => {
    const opened = `\${{`.repeat(300_000);

    expect(cpuMsOf(() => piecesIn(opened))).toBeLessThan(LINEAR_WITHIN_MS);
  });
});

describe('a templated string', () => {
  it('reads plain text as it is written', () => {
    expect(textOf(templated('https://slack.com/api'), against)).toBe(
      'https://slack.com/api',
    );
  });

  it('reads each piece into the text around it', () => {
    const template = templated(
      'Asked: ',
      compile('ask.body', { location: at }),
      ' (',
      compile('task.count', { location: at }),
      ')',
    );

    expect(requiredTextOf(template, against)).toBe(
      'Asked: The queue is stuck. (3)',
    );
  });

  it('reads a lone expression as its own value', () => {
    expect(textOf(templated(compile('ask.body')), against)).toBe(
      'The queue is stuck.',
    );
    expect(textOf(templated(compile('ask.nothing')), against)).toBeNull();
  });

  it('reads what cannot be read as nothing, or rejects it where it is required', () => {
    const template = templated(
      'Asked: ',
      compile('ask.nothing', { location: at }),
    );

    expect(textOf(template, against)).toBe('Asked: ');
    expect(() => requiredTextOf(template, against)).toThrow(
      ExpressionFailedError,
    );
  });
});

describe('a structured value', () => {
  it('reads a map and list as the structure written, pieces read in', () => {
    const structured: Structured = {
      kind: 'map',
      entries: [
        {
          key: 'text',
          value: {
            kind: 'templated',
            templated: templated(compile('ask.body')),
          },
        },
        { key: 'unfurl', value: { kind: 'value', value: false } },
        {
          key: 'tags',
          value: {
            kind: 'list',
            items: [{ kind: 'templated', templated: templated('queue') }],
          },
        },
      ],
    };

    expect(requiredValueOf(structured, against)).toEqual({
      text: 'The queue is stuck.',
      unfurl: false,
      tags: ['queue'],
    });
  });

  it('keeps a lone expression’s value whole, however it is shaped', () => {
    const structured: Structured = {
      kind: 'templated',
      templated: templated(compile('{"text": ask.body}')),
    };

    expect(requiredValueOf(structured, against)).toEqual({
      text: 'The queue is stuck.',
    });
  });

  it('writes numbers CEL counted as JSON numbers', () => {
    expect(asJson({ count: 3n, name: 'queue' })).toBe(
      '{"count":3,"name":"queue"}',
    );
  });

  it('writes the value of an expression as JSON, so integers CEL counted are numbers', () => {
    const structured: Structured = {
      kind: 'map',
      entries: [
        {
          key: 'count',
          value: {
            kind: 'templated',
            templated: templated(compile('size(ask.labels)')),
          },
        },
        {
          key: 'bytes',
          value: { kind: 'templated', templated: templated(compile('b"hi"')) },
        },
      ],
    };

    expect(
      requiredValueOf(structured, { ask: { labels: ['bug', 'ui'] } }),
    ).toEqual({ count: 2, bytes: 'aGk=' });
  });

  it('writes an integer too large for a JSON number as its exact digits', () => {
    expect(asJson({ id: 2n ** 63n - 1n })).toBe('{"id":"9223372036854775807"}');
  });
});

describe('what is written with several expressions', () => {
  const text = new CelExpressionEngine().compile('text', { location: 'body' });
  const against = { text: 'a'.repeat(30_000_000) };
  const field = { kind: 'templated', templated: { parts: [text] } } as const;

  it('counts a request as a whole', () => {
    const body = (fields: number) => ({
      kind: 'list' as const,
      items: Array.from({ length: fields }, () => field),
    });

    expect(() => requiredBodyOf(body(3), against)).toThrow(
      'body: answers with more than 70,000,000 characters',
    );
    expect(requiredBodyOf(body(1), against)?.json).toBe(true);
  });

  it('counts a text as a whole', () => {
    expect(() =>
      requiredTextOf({ parts: [text, ' ', text, ' ', text] }, against),
    ).toThrow('body: puts together a text of 90,000,002 characters');
  });
});
