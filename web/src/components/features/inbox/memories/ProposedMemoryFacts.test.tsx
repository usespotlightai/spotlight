import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ProposedMemoryFacts } from '@/components/features/inbox/memories/ProposedMemoryFacts';
import type { ProposedMemory } from '@/lib/memory';
import { scrollViewport, watchResizes } from '@/test/resize';

const MEMORY: ProposedMemory = {
  id: 'memory_1',
  body: 'Name branches after the ticket.',
  state: 'accepted',
  scope: 'team',
  repository: null,
  paths: [],
  forgets: null,
  draft: {
    key: 'branch-names',
    folder: { repository: 'acme/handbook', path: 'memory/core' },
    file: 'branch-names.md',
    text: 'Name branches after the ticket.\n',
    hcl: '',
    writable: false,
  },
  pullRequest: null,
  acceptedBy: { id: 'user_1', name: 'Ada', image: null },
  closedBy: null,
  settledAt: null,
  ending: null,
  harness: null,
  steps: [],
  notes: [],
  restsOn: 'run',
  replaces: null,
  alike: [],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

const RUN = {
  path: '/w/acme/team/team_1/runs/run_1',
  title: 'Add retries to the billing webhook',
};

describe('ProposedMemoryFacts', () => {
  it('names the file to add where Spotlight cannot write it', () => {
    render(
      <MemoryRouter>
        <ProposedMemoryFacts
          memory={MEMORY}
          failure={null}
          source={RUN}
          bodyId="memory-body"
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByText('acme/handbook/memory/core/branch-names.md'),
    ).toBeVisible();
  });

  it('names no file once Spotlight writes it in a pull request', () => {
    render(
      <MemoryRouter>
        <ProposedMemoryFacts
          failure={null}
          memory={{ ...MEMORY, draft: { ...MEMORY.draft, writable: true } }}
          source={RUN}
          bodyId="memory-body"
        />
      </MemoryRouter>,
    );

    expect(screen.queryByText(/branch-names\.md/)).not.toBeInTheDocument();
  });

  it('offers to show the whole memory when it is cut off', () => {
    const measure = watchResizes();
    const { container } = render(
      <MemoryRouter>
        <ProposedMemoryFacts
          memory={MEMORY}
          failure={null}
          source={RUN}
          bodyId="memory-body"
        />
      </MemoryRouter>,
    );
    measure(scrollViewport(container), {
      clientHeight: 128,
      scrollHeight: 400,
    });

    expect(
      screen.getByRole('button', { name: 'Show the whole memory' }),
    ).toHaveAttribute('aria-expanded', 'false');
  });

  it('links its source to the run that proposed it, without quoting the run', () => {
    render(
      <MemoryRouter>
        <ProposedMemoryFacts
          failure={null}
          memory={{
            ...MEMORY,
            harness: 'claude-code',
            notes: [
              {
                position: 1,
                by: 'person',
                author: null,
                text: 'Three endpoints answer 410 Gone.',
              },
            ],
          }}
          source={RUN}
          bodyId="memory-body"
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: RUN.title })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/runs/run_1',
    );
    expect(screen.queryByText('Three endpoints answer 410 Gone.')).toBeNull();
  });
});
