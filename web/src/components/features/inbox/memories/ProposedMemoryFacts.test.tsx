import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ProposedMemoryFacts } from '@/components/features/inbox/memories/ProposedMemoryFacts';
import type { ProposedMemory } from '@/lib/memory';
import { scrollViewport, watchResizes } from '@/test/resize';

const MEMORY: ProposedMemory = {
  id: 'memory_1',
  kind: 'preference',
  body: 'Name branches after the ticket.',
  source: 'person',
  state: 'proposed',
  scope: 'team',
  repository: null,
  paths: [],
  supersedes: null,
  retires: null,
  editable: true,
  inactiveMemories: [],
  similarTo: null,
  decision: null,
  harness: null,
  steps: [],
  notes: [],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

const RUN = {
  path: '/w/acme/team/team_1/runs/run_1',
  title: 'Add retries to the billing webhook',
};

describe('ProposedMemoryFacts', () => {
  it('names the active memory it may repeat, and why', () => {
    render(
      <MemoryRouter>
        <ProposedMemoryFacts
          memory={{
            ...MEMORY,
            similarTo: {
              memoryId: 'memory_2',
              handle: 'M-2',
              body: 'Name each branch after its ticket.',
              reason: 'Both name a branch after its ticket.',
            },
          }}
          run={RUN}
          editing={false}
          pending={false}
          body={MEMORY.body}
          bodyId="memory-body"
          onBody={() => {}}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByText(
        (_, node) =>
          node?.tagName === 'P' &&
          node.textContent.startsWith('Similar to M-2:'),
      ),
    ).toBeVisible();
    expect(
      screen.getByText('Name each branch after its ticket.'),
    ).toBeVisible();
    expect(
      screen.getByText('Both name a branch after its ticket.'),
    ).toBeVisible();
  });

  it('offers to show the whole memory when it is cut off', () => {
    const measure = watchResizes();
    const { container } = render(
      <MemoryRouter>
        <ProposedMemoryFacts
          memory={MEMORY}
          run={RUN}
          editing={false}
          pending={false}
          body={MEMORY.body}
          bodyId="memory-body"
          onBody={() => {}}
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
          run={RUN}
          editing={false}
          pending={false}
          body={MEMORY.body}
          bodyId="memory-body"
          onBody={() => {}}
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
