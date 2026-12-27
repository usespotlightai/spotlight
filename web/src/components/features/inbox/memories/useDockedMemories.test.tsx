import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { useDockedMemories } from '@/components/features/inbox/memories/useDockedMemories';
import { seedMemoryReviews } from '@/mocks/world/inbox-memories';

const RUN_ID = 'run_retries_2';
let mayDecide = true;

vi.mock('@/hooks/api/useMemoryReview', () => ({
  useMemoryReviews: () => [
    { data: { ...seedMemoryReviews()[RUN_ID], mayDecide } },
  ],
}));
vi.mock('@/hooks/api/useAcceptMemory', () => ({
  useAcceptMemory: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/api/useRejectMemory', () => ({
  useRejectMemory: () => ({ mutate: vi.fn(), isPending: false }),
}));

function Docked() {
  return useDockedMemories({
    slug: 'acme',
    teamId: 'team_1',
    taskId: 'task_1',
    runIds: [RUN_ID],
    runTitle: 'Add retries to the billing webhook',
  }).map((each) => <div key={each.id}>{each.content}</div>);
}

describe('the memories docked at the message box', () => {
  it.each([true, false])('can be decided only by who may (%s)', (may) => {
    mayDecide = may;
    render(<Docked />, { wrapper: MemoryRouter });

    const enabled = screen
      .getAllByRole('button', { name: /^(Remember|Dismiss) memory/ })
      .map((each) => !each.hasAttribute('disabled'));

    expect(new Set(enabled)).toEqual(new Set([may]));
  });
});
