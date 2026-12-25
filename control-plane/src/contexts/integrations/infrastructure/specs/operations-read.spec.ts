import type { OperationRecord } from '@integrations/infrastructure/specs/operation-record';
import { operationsRead } from '@integrations/infrastructure/specs/operations-read';
import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { describe, expect, it } from 'vitest';

const record = (over: Partial<OperationRecord> = {}): OperationRecord => ({
  name: 'get-pet',
  upstream: 'getPet',
  description: 'Find a pet.',
  inputs: [],
  writes: false,
  call: { kind: 'mcp', tool: 'getPet' },
  ...over,
});

describe('operationsRead', () => {
  it('skips an operation whose name is too long, says so, and keeps the others', () => {
    const read = operationsRead({
      operations: [
        record({ name: 'long', upstream: 'x'.repeat(100_000) }),
        record(),
      ],
      skipped: [],
    });

    expect(read.operations.map((each) => each.upstream)).toEqual(['getPet']);
    expect(read.skipped).toEqual([
      expect.stringMatching(
        /^skips x{100,130} …\. It has a name of 100000 characters\. Spotlight takes names of at most 1024 characters$/,
      ),
    ]);
  });

  it('skips an operation whose input nests allOf too deep, says so, and keeps the others', () => {
    let schema: unknown = { type: 'string' };
    for (let level = 0; level < 65; level += 1) {
      schema = { allOf: [schema] };
    }

    const read = operationsRead({
      operations: [
        record({
          name: 'deep',
          upstream: 'deepPet',
          inputs: [
            { name: 'filter', schema, required: false, description: null },
          ],
        }),
        record(),
      ],
      skipped: [],
    });

    expect(read.operations.map((each) => each.upstream)).toEqual(['getPet']);
    expect(read.skipped).toEqual([
      'skips deepPet. It takes filter, whose schema nests allOf more than 64 levels deep',
    ]);
  });

  it('reads an operation of 100,000 inputs without holding everything else up', () => {
    const names = Array.from({ length: 100_000 }, (_, at) => `input${at}`);
    const read = () =>
      operationsRead({
        operations: [
          record({
            inputs: names.map((name) => ({
              name,
              schema: {},
              required: false,
              description: null,
            })),
            call: {
              kind: 'graphql',
              endpoint: 'https://api.pets.example/graphql',
              operation: 'query',
              field: 'pet',
              document: 'query pet { pet }',
              variables: names,
            },
          }),
        ],
        skipped: [],
      });

    expect(cpuMsOf(read)).toBeLessThan(LINEAR_WITHIN_MS);
  });
});
