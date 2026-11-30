import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AgentWorkPaused } from '@/components/features/runs/AgentWorkPaused';
import type { UsageLimitResponseDto } from '@/lib/api';

const limits: { data: UsageLimitResponseDto[] | undefined } = {
  data: undefined,
};

vi.mock('@/hooks/api/useUsageLimits', () => ({
  useUsageLimits: () => limits,
}));

describe('AgentWorkPaused', () => {
  it('shows nothing while no agent account is paused', () => {
    limits.data = [];

    const { container } = render(<AgentWorkPaused slug="acme" />);

    expect(container).toBeEmptyDOMElement();
  });

  it('says once, for the whole workspace, that agent work is paused until the reset', () => {
    limits.data = [
      {
        harness: 'claude-code',
        harnessName: 'Claude Code',
        message: "You've hit your weekly limit · resets 3pm (UTC)",
        resetsAt: '2099-11-30T15:00:00.000Z',
        resetKnown: true,
        since: '2099-11-30T03:11:12.875Z',
      },
    ];

    render(<AgentWorkPaused slug="acme" />);

    expect(
      screen.getByRole('status', { name: 'Agent work is paused' }),
    ).toHaveTextContent(
      /^Agent work is paused: the Claude Code account hit its weekly limit\. Resumes at Nov 30, 15:00 UTC\.$/,
    );
  });
});
