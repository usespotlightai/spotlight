import { parse } from '@marcbachmann/cel-js';
import { isQuick } from '@platform/expressions/quick-expression';
import { describe, expect, it } from 'vitest';

describe('isQuick', () => {
  it.each([
    'body.issue.title',
    'body.items[0].id',
    "headers['x-event'] == 'push' && body.count > 3",
    "!(body.draft == true) || body.action in ['opened', 'closed']",
    'has(body.issue.assignee)',
    "body.type.startsWith('image/')",
    "body.issue.title + ': ' + body.issue.text",
    "body.merged ? 'merged' : body.state",
  ])('knows that %s takes few steps', (source) => {
    expect(isQuick(parse(source).ast)).toBe(true);
  });

  // Looked at more than once for each part, this would never end.
  it('looks once at each part of a long sum', () => {
    const source = `'a'${' + b'.repeat(400)}`;

    expect(isQuick(parse(source).ast)).toBe(true);
  });

  it.each([
    "body.text.matches('a+')",
    'body.items.exists(item, item == 1)',
    'body.items.map(item, item.id)',
    "body.text.contains('a')",
    'size(body.text) > 3',
    'body.text.startsWith(body.other)',
    'body.items[body.at]',
    // Each of these can go through all of what it reads.
    'body.one == body.other',
    'body.id in body.items',
    'body.items + body.items',
    "body.text + 'a' == 'b'",
    // A quick part does not make the whole quick.
    "body.quick == 1 && body.text.matches('a+')",
    "body.quick ? 'a' : body.text.replace('a', 'b')",
    "body.text.matches('a+') ? 'a' : 'b'",
    "'a' + body.items.map(item, item.id)[0]",
    '[body.items, body.items]',
    "{'a': body.items}",
  ])('does not take %s for one', (source) => {
    expect(isQuick(parse(source).ast)).toBe(false);
  });
});
