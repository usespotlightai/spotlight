import {
  describedAs,
  firstByName,
  type OperationRecord,
  toolWordsOf,
} from '@integrations/infrastructure/specs/operation-record';
import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { describe, expect, it } from 'vitest';

describe('toolWordsOf', () => {
  it.each([
    ['getPet', 'get-pet'],
    ['search_issues', 'search-issues'],
    ['admin.tools.list', 'admin-tools-list'],
    ['getHTTPResponse', 'get-http-response'],
    ['HTTPServer', 'http-server'],
    ['APIv2Token', 'ap-iv2-token'],
    ['AAa', 'a-aa'],
    ['listURLs', 'list-ur-ls'],
    ['listPullRequests', 'list-pull-requests'],
    ['parseURL', 'parse-url'],
    ['ABCd', 'ab-cd'],
    ['aB2C', 'a-b2-c'],
    ['DATA_EXPORT_v2', 'data-export-v2'],
    ['ÜbergrößeABc', 'bergr-e-a-bc'],
    ['日本', ''],
  ])('names %s in the words %s', (upstream, words) => {
    expect(toolWordsOf(upstream)).toBe(words);
  });

  it('names a tool of 100,000 capitals without holding everything else up', () => {
    const capitals = 'A'.repeat(100_000);

    expect(cpuMsOf(() => toolWordsOf(capitals))).toBeLessThan(LINEAR_WITHIN_MS);
  });
});

describe('describedAs', () => {
  it('keeps 1,000 characters, and leaves an emoji on the border out', () => {
    expect(describedAs('x'.repeat(1_001), 'pet')).toBe('x'.repeat(1_000));
    expect(describedAs(`${'x'.repeat(999)}😀`, 'pet')).toBe('x'.repeat(999));
    expect(describedAs(`${'x'.repeat(998)}😀`, 'pet')).toBe(
      `${'x'.repeat(998)}😀`,
    );
  });
});

describe('firstByName', () => {
  const record = (upstream: string): OperationRecord => ({
    name: 'get-pet',
    upstream,
    description: 'Find a pet.',
    inputs: [],
    writes: false,
    call: { kind: 'mcp', tool: upstream },
  });

  it('says which operation it skips in a line a person can read', () => {
    const { skipped } = firstByName([
      record('getPet'),
      record('x'.repeat(1_000)),
    ]);

    expect(firstOf(skipped)).toMatch(
      /^skips x+ …\. Another operation is also called get-pet$/,
    );
    expect(firstOf(skipped)?.length).toBeLessThan(200);
  });

  it('gives a name to the operation after one whose own name is too long', () => {
    const { operations, skipped } = firstByName([
      record('x'.repeat(1_025)),
      record('getPet'),
    ]);

    expect(operations.map((each) => each.upstream)).toEqual(['getPet']);
    expect(skipped).toEqual([
      expect.stringMatching(/^skips x+ …\. It has a name of 1025 characters/),
    ]);
  });
});
