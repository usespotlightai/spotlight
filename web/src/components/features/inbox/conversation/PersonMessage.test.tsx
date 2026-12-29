import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PersonMessage } from '@/components/features/inbox/conversation/PersonMessage';
import { htmlElement } from '@/test/elements';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PersonMessage', () => {
  it('opens a long message that is cut off', () => {
    const notices: (() => void)[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          notices.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    const { container } = render(
      <PersonMessage
        at="2026-08-29T12:00:00.000Z"
        body="Why does this log keep failing?"
        attachments={[]}
        authors={[]}
      />,
    );
    const viewport = htmlElement(
      container.querySelector<HTMLElement>(
        '[data-slot="scroll-area-viewport"]',
      ),
    );
    Object.defineProperty(viewport, 'clientHeight', { value: 128 });
    Object.defineProperty(viewport, 'scrollHeight', { value: 400 });
    act(() => {
      for (const notice of notices) {
        notice();
      }
    });

    expect(
      screen.getByRole('button', { name: 'Show the whole message' }),
    ).toHaveAttribute('aria-expanded', 'false');
  });

  it('names everyone who wrote the message, and says when', () => {
    render(
      <PersonMessage
        at="2026-08-29T12:00:00.000Z"
        body="Cap it at 500."
        attachments={[]}
        authors={[
          { id: 'user_1', name: 'Anna', image: null },
          { id: 'user_2', name: 'Ben', image: null },
        ]}
      />,
    );

    expect(screen.getByText('Anna and Ben')).toBeInTheDocument();
    expect(screen.getByRole('time')).toBeInTheDocument();
  });

  it('shows no header where nobody is named', () => {
    render(
      <PersonMessage
        at="2026-08-29T12:00:00.000Z"
        body="Cap it at 500."
        attachments={[]}
        authors={[]}
      />,
    );

    expect(screen.queryByRole('time')).not.toBeInTheDocument();
  });
});
