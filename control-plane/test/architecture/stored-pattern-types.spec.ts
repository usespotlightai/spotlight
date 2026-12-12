import { describe, expect, it } from 'vitest';

import {
  detectorTypes,
  recordedTypes,
  storedTypeViolations,
} from './stored-pattern-types';

describe('stored pattern types', () => {
  it('moves the stored patterns of a detector whose type changed', () => {
    expect(storedTypeViolations(recordedTypes(), detectorTypes())).toEqual([]);
  });

  it("finds a type changed without a migration, or with one that does not set that detector's stored type", () => {
    const history = {
      'slow-setup': [{ type: 'process', migration: null }],
      'retry-loop': [
        { type: 'process', migration: null },
        { type: 'codebase', migration: 'moves_slow_setup' },
      ],
      'cost-outlier': [
        { type: 'station', migration: null },
        { type: 'codebase', migration: 'names_cost_outlier' },
      ],
    };

    expect(
      storedTypeViolations(
        history,
        {
          'slow-setup': 'codebase',
          'retry-loop': 'codebase',
          'cost-outlier': 'codebase',
        },
        (tag) =>
          tag === 'names_cost_outlier'
            ? `-- 'cost-outlier' moves later.\nSELECT 1 FROM "pattern" WHERE "detector" = 'cost-outlier'`
            : `UPDATE "pattern" SET "type" = 'codebase' WHERE "detector" = 'slow-setup'`,
      ),
    ).toEqual([
      'slow-setup finds patterns about codebase, and stored ones are about process: add a migration that moves them, then record it in stored-pattern-types.json',
      'retry-loop became codebase without a migration that moves its stored patterns',
      'cost-outlier became codebase without a migration that moves its stored patterns',
    ]);
  });
});
