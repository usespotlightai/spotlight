import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { sanitizedForCel } from '@platform/expressions/cel-variables';
import {
  ExpressionError,
  ExpressionFailedError,
} from '@platform/expressions/expression.errors';
import {
  evaluateText,
  isTrue,
  required,
  requiredText,
} from '@platform/expressions/readings';
import { Scope } from '@platform/expressions/scope';
import { describe, expect, it } from 'vitest';

const expressions = new CelExpressionEngine();
const compile = expressions.compile.bind(expressions);

const payload = {
  body: sanitizedForCel({
    type: 'Issue',
    action: 'update',
    data: { identifier: 'ENG-42', state: { name: 'Done' }, labels: ['bug'] },
  }),
  headers: sanitizedForCel({ 'linear-delivery': 'd_1' }),
};

describe('compiling an expression', () => {
  it('parses it once, and evaluates it against a payload', () => {
    expect(compile('body.data.identifier').evaluate(payload)).toBe('ENG-42');
  });

  it('rejects one that will not parse', () => {
    expect(() => compile('body.data. ==')).toThrow(ExpressionError);
    expect(() => compile('   ')).toThrow(/is empty/);
  });

  it('rejects one longer than anybody would write', () => {
    expect(() => compile(`"${'a'.repeat(2_100)}"`)).toThrow(/longer than/);
  });

  it('takes one of 2,000 characters, and names the start of a longer one', () => {
    const longest = `"${'a'.repeat(1_998)}"`;

    expect(compile(longest).evaluate({})).toBe('a'.repeat(1_998));
    expect(() => compile(`${longest} `)).not.toThrow();
    expect(() => compile(`"${'a'.repeat(1_999)}"`)).toThrow(
      `"${'a'.repeat(39)}: is longer than 2000 characters`,
    );
  });

  it('carries the reason it would not parse', () => {
    expect(() => compile('body.data. ==')).toThrow(/^body\.data\. ==: \S/);
  });

  it('keeps what was written, without the spaces around it', () => {
    expect(compile('  body.type ').source).toBe('body.type');
  });
});

describe('reading a JSON text', () => {
  const form = {
    body: sanitizedForCel({
      payload: '{"type":"block_actions","actions":[{"value":"accept 2"}]}',
    }),
  };

  it('reads the value inside a form field', () => {
    expect(
      compile('parseJson(body.payload).actions[0].value').evaluate(form),
    ).toBe('accept 2');
  });

  it('checks against a scope', () => {
    expect(
      expressions.check(
        'parseJson(body.payload).type == "block_actions"',
        Scope.of({ body: 'dyn' }),
      ).valid,
    ).toBe(true);
  });
});

describe('decoding HTML escapes', () => {
  const unescaped = (text: string) =>
    compile('htmlUnescape(body.text)').evaluate({
      body: sanitizedForCel({ text }),
    });

  it.each([
    ['a &amp; b', 'a & b'],
    ['a &lt; b', 'a < b'],
    ['a &gt; b', 'a > b'],
    ['&lt;b&gt; &amp; &gt;', '<b> & >'],
    ['&amp;lt;', '&lt;'],
    ['&amp;amp;', '&amp;'],
    ['no entities', 'no entities'],
    ['', ''],
  ])('turns %j into %j', (text, expected) => {
    expect(unescaped(text)).toBe(expected);
  });

  it('checks against a scope as a string', () => {
    expect(
      expressions.check('htmlUnescape(body.text)', Scope.of({ body: 'dyn' })),
    ).toEqual({ valid: true, type: 'string' });
  });
});

describe('whether an expression is true', () => {
  it('is true only where it is plainly true', () => {
    expect(isTrue(compile('body.type == "Issue"'), payload)).toBe(true);
    expect(isTrue(compile('body.type == "Comment"'), payload)).toBe(false);
  });

  it('reads a nested value the way a person would write it', () => {
    expect(isTrue(compile('body.data.state.name == "Done"'), payload)).toBe(
      true,
    );
  });

  it('is true where every part of it is true', () => {
    expect(
      isTrue(
        compile('body.type == "Issue" && body.data.state.name == "Done"'),
        payload,
      ),
    ).toBe(true);
  });

  it('is not true where the payload has no such field', () => {
    expect(
      isTrue(compile('body.data.state.name == "Done"'), {
        body: sanitizedForCel({ type: 'Comment' }),
      }),
    ).toBe(false);
    expect(isTrue(compile('nothing.at.all'), payload)).toBe(false);
  });

  it('lets a person check whether a field is there at all', () => {
    expect(isTrue(compile('has(body.data)'), payload)).toBe(true);
    expect(isTrue(compile('has(body.nothing)'), payload)).toBe(false);
  });

  it('is false for anything that is not a boolean', () => {
    expect(isTrue(compile('body.type'), payload)).toBe(false);
    expect(isTrue(compile('1'), payload)).toBe(false);
  });
});

describe('what an expression evaluates to as text', () => {
  it('reads text as it is', () => {
    expect(evaluateText(compile('body.data.identifier'), payload)).toBe(
      'ENG-42',
    );
  });

  it('reads a header the service set', () => {
    expect(evaluateText(compile('headers["linear-delivery"]'), payload)).toBe(
      'd_1',
    );
  });

  it('reads a number as the name it is', () => {
    expect(evaluateText(compile('42'), payload)).toBe('42');
  });

  it('reads nothing where the payload names nothing', () => {
    expect(evaluateText(compile('body.nothing'), payload)).toBeNull();
    expect(evaluateText(compile('""'), payload)).toBeNull();
  });

  it('reads nothing where the value is not a single thing', () => {
    expect(evaluateText(compile('body.data'), payload)).toBeNull();
    expect(evaluateText(compile('body.data.labels'), payload)).toBeNull();
  });
});

describe('sanitizing a payload for CEL', () => {
  it('keeps what an expression is meant to read', () => {
    const value = sanitizedForCel({ a: 1, b: { c: 'x' }, d: [1, 2] });

    expect(value).toMatchObject({ a: 1, d: [1, 2], b: { c: 'x' } });
  });

  it('drops the names that go past a plain object', () => {
    const value = sanitizedForCel(
      JSON.parse('{"__proto__":{"polluted":true},"ok":1}'),
    );
    if (typeof value !== 'object' || value === null) {
      throw new Error('expected an object');
    }

    expect(value).toHaveProperty('ok', 1);
    expect(Object.keys(value)).toEqual(['ok']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('keeps the values an expression gives, such as integers, bytes, timestamps and maps', () => {
    const read = expressions
      .compile(
        '{"n": size([1, 2]), "b": b"hi", "at": timestamp("2026-11-28T09:00:00Z"), "took": duration("90s"), "u": 2u}',
      )
      .evaluate({});
    const value = sanitizedForCel({
      read,
      map: new Map<unknown, unknown>([['a', { __proto__: null, n: 1n }]]),
    });

    expect(value).toEqual({
      read,
      map: new Map([['a', { n: 1n }]]),
    });
    expect(
      expressions
        .compile('value.read.at < timestamp("2027-01-01T00:00:00Z")')
        .evaluate({ value }),
    ).toBe(true);
  });

  it('leaves objects inheriting nothing at all', () => {
    expect(Object.getPrototypeOf(sanitizedForCel({ a: 1 }))).toBeNull();
  });

  it('rejects a payload nested deeper than anyone would read', () => {
    let deep: Record<string, unknown> = { end: true };
    for (let at = 0; at < 40; at += 1) {
      deep = { deep };
    }

    expect(() => sanitizedForCel(deep)).toThrow(/nested deeper/);
  });

  it('rejects a list longer than anyone would walk', () => {
    expect(() =>
      sanitizedForCel({ many: Array.from({ length: 600 }, () => 1) }),
    ).toThrow('the list the payload.many: has 600 items, and the most');
  });

  it('reads a payload as deep, as long and as big as it may be, and no more', () => {
    const nested = (levels: number, inner: (each: unknown) => unknown) =>
      Array.from({ length: levels }).reduce<unknown>(inner, 1);
    const inLists = (each: unknown) => [each];
    const inMaps = (each: unknown) => new Map([['a', each]]);
    const inObjects = (each: unknown) => ({ a: each });
    // The value itself, 40 lists, and what is in them.
    const values = (count: number) =>
      Array.from({ length: 40 }, (_, at) =>
        Array.from({ length: at === 0 ? count - 41 - 39 * 499 : 499 }, () => 1),
      );

    for (const inner of [inLists, inMaps, inObjects]) {
      expect(() => sanitizedForCel(nested(24, inner))).not.toThrow();
      expect(() => sanitizedForCel(nested(25, inner))).toThrow(/nested deeper/);
    }

    expect(sanitizedForCel(Array.from({ length: 512 }, () => 1))).toHaveLength(
      512,
    );
    expect(() => sanitizedForCel(Array.from({ length: 513 }, () => 1))).toThrow(
      /has 513 items/,
    );
    expect(() => sanitizedForCel(values(20_000))).not.toThrow();
    expect(() => sanitizedForCel(values(20_001))).toThrow(
      /more than 20000 values/,
    );
  });

  it('drops the names that go past a plain object in lists and maps also', () => {
    const unsafe: unknown = JSON.parse(
      '{"__proto__":1,"constructor":2,"prototype":3,"ok":4}',
    );
    const value = sanitizedForCel([unsafe, new Map([['a', unsafe]])]);

    expect(value).toEqual([{ ok: 4 }, new Map([['a', { ok: 4 }]])]);
  });

  it('rejects a payload that has more than can be read', () => {
    const wide = Object.fromEntries(
      Array.from({ length: 400 }, (_, at) => [
        `k${at}`,
        Array.from({ length: 400 }, () => 1),
      ]),
    );

    expect(() => sanitizedForCel(wide)).toThrow(/more than 20000 values/);
  });
});

describe('checking an expression against what it may read', () => {
  const scope = Scope.of({
    body: 'dyn',
    task: { schema: { line: 'string', marks: 'map<string, string>' } },
  });
  const reason = (source: string) => {
    const checked = expressions.check(source, scope);

    return checked.valid ? null : checked.reason;
  };

  it('finds nothing wrong with one that reads only what is there', () => {
    expect(reason('task.marks["linear.issue"]')).toBeNull();
    expect(reason('body.anything.at.all')).toBeNull();
  });

  it('rejects one that misspells a field Spotlight shapes', () => {
    expect(reason('task.lnie')).toMatch(/No such key: lnie/);
  });

  it('rejects one that names something not there at all', () => {
    expect(reason('tsak.line')).toMatch(/Unknown variable: tsak/);
  });

  it('rejects one that could never evaluate', () => {
    expect(reason('task.line + 1')).toMatch(/no such overload/);
  });

  it('rejects one longer than anybody would write', () => {
    expect(reason(`"${'a'.repeat(2_100)}"`)).toMatch(/longer than/);
  });

  it('still compiles one it rejects, to read the way it always read', () => {
    expect(
      evaluateText(compile('ask.body'), {
        ask: { body: 'The queue is stuck.' },
      }),
    ).toBe('The queue is stuck.');
  });

  it('reads a map that mixes what it contains', () => {
    const source = '{"channel": body.channel, "text": "Got it."}';

    expect(reason(source)).toBeNull();
    expect(
      compile(source).evaluate({ body: sanitizedForCel({ channel: 'C1' }) }),
    ).toEqual({ channel: 'C1', text: 'Got it.' });
  });

  it('remembers where in the file it is written', () => {
    expect(compile('body.x', { location: 'actions.post.body' }).location).toBe(
      'actions.post.body',
    );
    expect(compile('body.x').location).toBeNull();
  });
});

describe('suggesting what a misspelling meant', () => {
  const scope = Scope.of({
    event: { schema: { arguments: { issue: 'string' }, name: 'string' } },
    task: { schema: { line: 'string', stationKey: 'string' } },
    issue: 'Issue',
  }).typed([['Issue', { identifier: 'string', state: { name: 'string' } }]]);
  const suggestion = (source: string) => {
    const checked = expressions.check(source, scope);

    return checked.valid ? undefined : checked.suggestion;
  };

  it('suggests the declared name nearest a misspelt one', () => {
    expect(suggestion('tsak.line')).toBe('task');
  });

  it('suggests the field nearest a misspelt one, with the way to it', () => {
    expect(suggestion('event.argumnts')).toBe('event.arguments');
    expect(suggestion('event.arguments.isue')).toBe('event.arguments.issue');
    expect(suggestion('task.stationkey == "x"')).toBe('task.stationKey');
  });

  it('follows a field into the type it names', () => {
    expect(suggestion('issue.state.nmae')).toBe('issue.state.name');
  });

  it('suggests nothing for a field of an item that only the expression names', () => {
    const checked = expressions.check(
      'issues.filter(each, each.state.nmae == "Done")',
      scope.and({ issues: 'list<Issue>' }),
    );

    expect(checked).toMatchObject({
      valid: false,
      reason: 'No such key: nmae',
      suggestion: null,
    });
  });

  it('suggests nothing where nothing declared is near', () => {
    expect(suggestion('whatever.line')).toBeNull();
    expect(suggestion('task.somethingelse')).toBeNull();
    expect(suggestion('task.line + 1')).toBeNull();
  });
});

describe('what a call cannot be made without', () => {
  const location = 'actions.post-message.request.body';

  it('is what the expression evaluates to', () => {
    expect(required(compile('body.type', { location }), payload)).toBe('Issue');
    expect(requiredText(compile('body.data.identifier'), payload)).toBe(
      'ENG-42',
    );
  });

  it('throws, naming where it is written, where it cannot be read', () => {
    const failing = () =>
      required(compile('body.data.missing', { location }), payload);

    expect(failing).toThrow(ExpressionFailedError);
    expect(failing).toThrow(`${location}: No such key: missing`);
  });

  it('is nothing, not a failure, where it plainly reads as nothing', () => {
    expect(requiredText(compile('""'), payload)).toBeNull();
    expect(requiredText(compile('body.data'), payload)).toBeNull();
  });
});

describe('checking an expression without compiling it', () => {
  const scope = Scope.of({
    task: { schema: { line: 'string', marks: 'map<string, string>' } },
  });

  it('names the type a sound one evaluates to', () => {
    expect(expressions.check('task.line == "core"', scope)).toEqual({
      valid: true,
      type: 'bool',
    });
    expect(expressions.check('task.marks["linear.issue"]', scope)).toEqual({
      valid: true,
      type: 'string',
    });
  });

  it('says why one does not check, and where in it', () => {
    const checked = expressions.check('task.lnie', scope);

    expect(checked).toMatchObject({ valid: false });
    expect(checked.valid ? null : checked.reason).toMatch(/No such key: lnie/);
    expect(checked.valid ? null : checked.span).toEqual({ start: 5, end: 9 });
    expect(checked.valid ? null : checked.suggestion).toBe('task.line');
  });

  it('rejects one that will not parse', () => {
    expect(expressions.check('task. ==', scope)).toMatchObject({
      valid: false,
    });
  });

  it('takes one of 2,000 characters, and says only that a longer one is too long', () => {
    expect(expressions.check(`"${'a'.repeat(1_998)}"`, scope)).toEqual({
      valid: true,
      type: 'string',
    });
    expect(expressions.check(`"${'a'.repeat(1_999)}"`, scope)).toEqual({
      valid: false,
      reason: 'is longer than 2000 characters',
      span: null,
      suggestion: null,
    });
  });
});
