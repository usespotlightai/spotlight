import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ChangeStackNotice } from '@/components/features/changes/ChangeStackNotice';
import type { ChangeStack } from '@/lib/change-stack';
import { StackTeamContext } from '@/lib/review-context';
import { stackWait } from '@/test/fixtures/change-stack-cases';
import { partial } from '@/test/partial';

vi.mock('@/hooks/api/useHarnesses', () => ({ useHarnesses: () => ({}) }));

const mutate = vi.fn();
const mutation = vi.fn<() => object>();
vi.mock('@/hooks/api/useGenerateStackAgain', () => ({
  useGenerateStackAgain: () => ({ mutate, ...mutation() }),
}));

beforeEach(() => {
  mutate.mockReset();
  mutation.mockReturnValue({ isPending: false });
});

const drafting = (
  waiting: string | null,
  minutesAwaited: number | null = null,
): ChangeStack => ({
  id: 'stack_1',
  runId: 'run_1',
  push: null,
  waiting,
  waitsFor: null,
  awaitingDraftSince:
    minutesAwaited === null
      ? null
      : new Date(Date.now() - minutesAwaited * 60_000).toISOString(),
  canGenerateAgain: false,
  repository: null,
  state: 'generating',
  failure: null,
  removed: [],
  check: null,
  files: [],
  cohorts: [],
});

describe('ChangeStackNotice', () => {
  it('says what it waits for in place of what it drafts, however long that takes', () => {
    render(
      <ChangeStackNotice
        stack={{ ...drafting(null, 90), waitsFor: stackWait('shared-draft') }}
        back={null}
      />,
    );

    expect(screen.getByText('Change stack waiting')).toBeInTheDocument();
    expect(
      screen.getByText(/^Waiting for another change stack/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Organizing|longer than usual/)).toBeNull();
  });

  it('says what an old server says of a hold (R11-P3-4)', () => {
    const { waitsFor: _, ...sent } = drafting(
      'Waiting for the usage limit to reset.',
    );
    render(
      <ChangeStackNotice stack={partial<ChangeStack>(sent)} back={null} />,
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

describe('ChangeStackNotice of a failed change stack', () => {
  const failed = (canGenerateAgain: boolean): ChangeStack => ({
    ...drafting(null),
    state: 'failed',
    failure: 'Spotlight didn’t get a usable draft.',
    canGenerateAgain,
  });

  const shown = (stack: ChangeStack, teamId: string | null = 'team_1') =>
    render(
      <StackTeamContext value={teamId}>
        <ChangeStackNotice stack={stack} back={null} />
      </StackTeamContext>,
    );

  const button = () => screen.queryByRole('button', { name: 'Generate again' });

  it('asks for it once more', async () => {
    shown(failed(true));

    await userEvent.click(
      screen.getByRole('button', { name: 'Generate again' }),
    );

    expect(mutate).toHaveBeenCalledExactlyOnceWith({
      teamId: 'team_1',
      stackId: 'stack_1',
    });
  });

  it('takes no second click while it asks', () => {
    mutation.mockReturnValue({ isPending: true });
    shown(failed(true));

    expect(button()).toBeDisabled();
  });

  it('has no button where the server offers none, for an old server, and on the public page', () => {
    const { unmount } = shown(failed(false));
    expect(button()).toBeNull();
    unmount();

    const { canGenerateAgain: _, ...sent } = failed(true);
    const old = shown(partial<ChangeStack>(sent));
    expect(button()).toBeNull();
    old.unmount();

    shown(failed(true), null);
    expect(button()).toBeNull();
  });
});
