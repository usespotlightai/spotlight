import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import {
  AgentInitiative,
  type TaskPolicy,
  UNTOUCHED_AT_MOST,
} from '@work/domain/services/agent-initiative';
import { describe, expect, it } from 'vitest';

const BUGS = LineId.of('line_bugs');

const policy = (over: Partial<TaskPolicy> = {}): TaskPolicy => ({
  lineIds: [BUGS],
  file: 'automatic',
  maxOpen: 3,
  ...over,
});

const refusal = (
  over: Partial<TaskPolicy> = {},
  own: { open?: number; untouchedInARow?: number } = {},
  line = BUGS,
) =>
  AgentInitiative.refusal(policy(over), line, {
    open: 0,
    untouchedInARow: 0,
    ...own,
  });

describe('AgentInitiative', () => {
  it('lets an agent start a task within its limits', () => {
    expect(refusal({}, { open: 2, untouchedInARow: 9 })).toBeNull();
  });

  it('lets it only propose until its team allows more', () => {
    expect(refusal({ file: 'propose' })).toBe('only-proposes');
    expect(refusal({}, {}, LineId.of('line_other'))).toBe('other-line');
    expect(refusal({ lineIds: [] })).toBe('other-line');
  });

  it('stops at its number of open tasks, and when nobody responds', () => {
    expect(refusal({}, { open: 3 })).toBe('enough-open');
    expect(refusal({ maxOpen: 0 })).toBe('enough-open');
    expect(refusal({}, { untouchedInARow: UNTOUCHED_AT_MOST })).toBe(
      'nobody-responds',
    );
  });
});
