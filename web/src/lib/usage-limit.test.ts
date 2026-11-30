import { describe, expect, it } from 'vitest';

import { pausedWordsOf } from '@/lib/usage-limit';

const NOW = new Date('2026-11-30T03:13:00.000Z');

const limit = {
  harness: 'claude-code',
  harnessName: 'Claude Code',
  message: "You've hit your weekly limit · resets 3pm (UTC)",
  resetsAt: '2026-11-30T15:00:00.000Z',
  resetKnown: true,
  since: '2026-11-30T03:11:12.875Z',
};

describe('pausedWordsOf', () => {
  it('says once that agent work is paused, which limit the account hit, and when it resumes', () => {
    expect(pausedWordsOf(limit, NOW)).toBe(
      'Agent work is paused: the Claude Code account hit its weekly limit. Resumes at 15:00 UTC.',
    );
  });

  it('says when Spotlight tries again when the harness named no reset', () => {
    expect(
      pausedWordsOf(
        {
          ...limit,
          message: 'Claude usage limit reached.',
          resetsAt: '2026-11-30T04:13:00.000Z',
          resetKnown: false,
        },
        NOW,
      ),
    ).toBe(
      'Agent work is paused: the Claude Code account hit its usage limit. It named no reset time, so Spotlight tries again at 04:13 UTC.',
    );
  });
});
