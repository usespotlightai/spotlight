import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { NotFound } from '@/components/shared/NotFound';
import { TabTitleContext } from '@/lib/tab-title';

describe('NotFound', () => {
  it('names what is missing in a heading and in its tab, with a way back (QA R6-40)', () => {
    const report = vi.fn(() => () => {});

    render(
      <MemoryRouter>
        <TabTitleContext value={report}>
          <NotFound title="Task not found" to="/w/acme/team/team_1">
            This team has no task at that address.
          </NotFound>
        </TabTitleContext>
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { name: 'Task not found' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the team' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1',
    );
    expect(report).toHaveBeenCalledWith({ name: 'Task not found' });
  });
});
