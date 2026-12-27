import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ChangeStackNotice } from '@/components/features/changes/ChangeStackNotice';
import type { ChangeStack } from '@/lib/change-stack';
import { partial } from '@/test/partial';

const drafting = (
  waiting: string | null,
  minutesAwaited: number | null = null,
): ChangeStack => ({
  id: 'stack_1',
  runId: 'run_1',
  push: null,
  waiting,
  awaitingDraftSince:
    minutesAwaited === null
      ? null
      : new Date(Date.now() - minutesAwaited * 60_000).toISOString(),
  repository: null,
  state: 'generating',
  failure: null,
  removed: [],
  check: null,
  files: [],
  cohorts: [],
});

describe('ChangeStackNotice', () => {
  it('says the stack waits for the usage limit where the stack would appear (R11-P3-4)', () => {
    render(
      <ChangeStackNotice
        stack={drafting('Waiting for the usage limit to reset.')}
        back={null}
      />,
    );

    expect(
      screen.getByText('Waiting for the usage limit to reset.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Organizing .* for review/),
    ).not.toBeInTheDocument();
  });

  it('says it groups the hunks while nothing holds it', () => {
    render(<ChangeStackNotice stack={drafting(null)} back={null} />);

    expect(screen.getByText(/Organizing .* for review/)).toBeInTheDocument();
  });

  it('says that it still waits for the session once that takes more than half an hour', () => {
    const { rerender } = render(
      <ChangeStackNotice stack={drafting(null, 29)} back={null} />,
    );
    expect(screen.getByText(/Organizing .* for review/)).toBeInTheDocument();

    rerender(<ChangeStackNotice stack={drafting(null, 31)} back={null} />);
    expect(screen.getByText(/taking longer than usual/)).toBeInTheDocument();
    expect(
      screen.queryByText(/Organizing .* for review/),
    ).not.toBeInTheDocument();
  });

  it('says nothing of the time when an old server does not send since when it waits', () => {
    const { awaitingDraftSince: _, ...sent } = drafting(null);
    render(
      <ChangeStackNotice stack={partial<ChangeStack>(sent)} back={null} />,
    );

    expect(screen.getByText(/Organizing .* for review/)).toBeInTheDocument();
  });

  it('says only what holds it, however long that takes', () => {
    render(
      <ChangeStackNotice
        stack={drafting('Waiting for the usage limit to reset.', 90)}
        back={null}
      />,
    );

    expect(screen.queryByText(/taking longer than usual/)).toBeNull();
  });
});
