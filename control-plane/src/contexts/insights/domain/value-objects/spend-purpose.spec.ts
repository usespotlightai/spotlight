import {
  countedFromWork,
  spendPurposeOf,
  spendSourceOf,
} from '@insights/domain/value-objects/spend-purpose';
import { describe, expect, it } from 'vitest';

describe('spendPurposeOf', () => {
  it.each([
    ['work.task', 'task-runs'],
    ['work.chat', 'agent-chats'],
    ['assist.change-review.change-stack', 'change-review'],
    ['assist.change-review.grade', 'change-review'],
    ['assist.replays.change-judge', 'judging'],
    ['assist.replays.side-by-side-judge', 'judging'],
    ['assist.insights.judge', 'judging'],
    ['replays.replay', 'replays'],
    ['replays.search', 'searches'],
    ['assist.memory.consolidate', 'memory'],
    ['assist.maintenance.group-corrections', 'maintenance'],
    ['assist.session', 'other'],
    ['assist.replays.not-a-judge', 'other'],
    ['deployment.probe', 'other'],
  ])('counts %s as %s', (source, purpose) => {
    expect(spendPurposeOf(source)).toBe(purpose);
  });
});

describe('spendSourceOf', () => {
  it('names a run by the purpose its owner names, or else by its requester', () => {
    expect(
      spendSourceOf({ owner: 'assist', kind: 'session' }, 'insights.judge'),
    ).toBe('assist.insights.judge');
    expect(spendSourceOf({ owner: 'replays', kind: 'search' }, null)).toBe(
      'replays.search',
    );
  });
});

describe('countedFromWork', () => {
  it('leaves only work’s runs to their own facts', () => {
    expect(countedFromWork({ owner: 'work' })).toBe(true);
    expect(countedFromWork({ owner: 'assist' })).toBe(false);
  });
});
