import {
  agentMood,
  type AgentMoodFacts,
} from '@work/domain/services/agent-mood';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-27T10:00:00Z');
const ago = (minutes: number): Date =>
  new Date(NOW.getTime() - minutes * 60_000);

const quiet: AgentMoodFacts = {
  runs: [],
  asksSomebody: false,
  active: true,
  failedAt: null,
  mergedAt: null,
};

const moodOf = (over: Partial<AgentMoodFacts>) =>
  agentMood({ ...quiet, ...over }, NOW);

describe('agentMood', () => {
  it('rests with nothing to do', () => {
    expect(moodOf({})).toBe('idle');
  });

  it('works while a runner has one of its runs, whatever else is true', () => {
    expect(
      moodOf({
        runs: ['queued', 'in-progress'],
        asksSomebody: true,
        active: false,
        failedAt: ago(1),
      }),
    ).toBe('working');
  });

  it('is queued while its runs only wait for a runner', () => {
    expect(moodOf({ runs: ['queued', 'queued'] })).toBe('queued');
  });

  it('waits for a person rather than being stuck or asleep', () => {
    expect(
      moodOf({ asksSomebody: true, active: false, failedAt: ago(1) }),
    ).toBe('waiting');
  });

  it('is stuck for a day after a run failed', () => {
    expect(moodOf({ failedAt: ago(23 * 60) })).toBe('stuck');
    expect(moodOf({ failedAt: ago(24 * 60) })).toBe('idle');
  });

  it('sleeps while it is paused or at its ceiling', () => {
    expect(moodOf({ active: false, mergedAt: ago(1) })).toBe('asleep');
  });

  it('is glad about a merge for ten minutes', () => {
    expect(moodOf({ mergedAt: ago(9) })).toBe('merged');
    expect(moodOf({ mergedAt: ago(10) })).toBe('idle');
  });
});
