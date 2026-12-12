import { describe, expect, it } from 'vitest';

import {
  chatTargets,
  memoryTargets,
  patternTargets,
  runTargets,
} from '@/lib/commands/searched-targets';
import {
  type CommandTarget,
  commandKeywords,
  commandMatch,
} from '@/lib/commands/targets';
import { required } from '@/lib/required';

const team = { id: 'team_1', name: 'Platform' };

const matches = (target: CommandTarget, search: string): boolean =>
  commandMatch(target.id, search, commandKeywords(target)) > 0;

describe('the targets of what a search found', () => {
  it('opens a chat on the Agent page', () => {
    const [chat] = chatTargets('acme', team, [
      { id: 'chat_1', title: 'Why do retries pile up?' },
    ]);

    expect(chat).toMatchObject({
      label: 'Why do retries pile up?',
      context: 'Platform',
      to: '/w/acme/team/team_1/agent/chat_1',
    });
  });

  it('names a memory by its first line, and keeps the rest to match on', () => {
    const memory = required(
      memoryTargets('acme', team, [
        {
          key: 'delivery/restart-staging',
          body: 'Restart the staging worker\nafter every deploy.',
        },
      ])[0],
    );

    expect(memory.label).toBe('Restart the staging worker');
    expect(memory.to).toBe(
      '/w/acme/team/team_1/memory?memory=delivery%2Frestart-staging',
    );
    expect(matches(memory, 'every deploy')).toBe(true);
  });

  it('opens a pattern in the Patterns tab of Insights', () => {
    const pattern = required(
      patternTargets('acme', team, [
        { id: 'pattern_1', summary: 'Agents read Retry-After as milliseconds' },
      ])[0],
    );

    expect(pattern.label).toBe('Agents read Retry-After as milliseconds');
    expect(pattern.to).toContain('tab=patterns');
    expect(pattern.to).toContain('pattern=pattern_1');
  });

  it('names a run by its task, says where and when it ran, and matches its id', () => {
    const run = required(
      runTargets('acme', team, [
        {
          id: '39c02e0f-6574-4c5b-ad1d-06e0cdb5e3a2',
          taskTitle: 'web: team Channels page',
          startedAt: '2026-12-02T04:21:00.000Z',
          station: { name: 'Code Review' },
        },
      ])[0],
    );

    expect(run.label).toBe('web: team Channels page');
    expect(run.context).toMatch(/^Code Review, /);
    expect(run.to).toBe(
      '/w/acme/team/team_1/runs/39c02e0f-6574-4c5b-ad1d-06e0cdb5e3a2',
    );
    expect(matches(run, '39c02e0f')).toBe(true);
  });
});
