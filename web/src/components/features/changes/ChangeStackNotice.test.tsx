import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ChangeStackNotice } from '@/components/features/changes/ChangeStackNotice';
import type { ChangeStack } from '@/lib/change-stack';

const drafting = (waiting: string | null): ChangeStack => ({
  id: 'stack_1',
  runId: 'run_1',
  push: null,
  waiting,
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
});
