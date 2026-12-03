import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CHECK_RESULTS } from '@replays/domain/services/replay-check-result';
import { describe, expect, it } from 'vitest';

const SHARED = join(
  __dirname,
  '../../../../../../data-plane/protocol/testdata/replay-check-results.json',
);

const isSharedResults = (
  value: unknown,
): value is { readonly results: readonly string[] } =>
  typeof value === 'object' &&
  value !== null &&
  'results' in value &&
  Array.isArray(value.results) &&
  value.results.every((each) => typeof each === 'string');

describe('the results of a replay check', () => {
  it('are the ones the spotlight CLI knows', () => {
    const shared: unknown = JSON.parse(readFileSync(SHARED, 'utf8'));

    if (!isSharedResults(shared)) {
      throw new Error(`${SHARED} does not list the results`);
    }

    expect([...CHECK_RESULTS]).toEqual(shared.results);
  });
});
