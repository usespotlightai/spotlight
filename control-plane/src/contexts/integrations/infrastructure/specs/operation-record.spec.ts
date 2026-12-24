import {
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

describe('firstByName', () => {
  it('says which operation it skips in a line a person can read', () => {
    const record = (upstream: string): OperationRecord => ({
      name: 'get-pet',
      upstream,
      description: 'Find a pet.',
      inputs: [],
      writes: false,
      call: { kind: 'mcp', tool: upstream },
    });
    const { skipped } = firstByName([
      record('getPet'),
      record('x'.repeat(100_000)),
    ]);

    expect(firstOf(skipped)).toMatch(
      /^skips x+ …\. Another operation is also called get-pet$/,
    );
    expect(firstOf(skipped)?.length).toBeLessThan(200);
  });
});
