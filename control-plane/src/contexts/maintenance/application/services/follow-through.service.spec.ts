import type { WorkPort } from '@maintenance/application/ports/work.port';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import type { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { RESOLVED_AFTER_MS } from '@maintenance/domain/aggregates/pattern.aggregate';
import { aFixingPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const FIXED_AT = new Date('2026-10-01T10:00:00.000Z');
const LATER = new Date(FIXED_AT.getTime() + RESOLVED_AFTER_MS + 1);

describe('following maintenance through', () => {
  it('resolves the other quiet patterns when one changed since the sweep read it', async () => {
    const changed = aFixingPattern('pattern_changed', FIXED_AT);
    const quiet = aFixingPattern('pattern_quiet', FIXED_AT);
    const saved: Pattern[] = [];
    const following = new FollowThrough(
      partial<PatternRepository>({
        fixing: async () => [changed, quiet],
        save: async (pattern) => {
          if (pattern.id.equals(changed.id)) {
            throw new PatternVersionConflictError();
          }
          saved.push(pattern);
        },
      }),
      partial<RecordCorrections>({}),
      partial<WorkPort>({}),
      { now: () => LATER, sleep: async () => {} },
      { inTransaction: (work) => work() },
    );

    await following.processDue();

    expect(saved.map((each) => [each.id.value, each.state])).toEqual([
      ['pattern_quiet', 'resolved'],
    ]);
  });
});
