import { render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useTextBarTop } from '@/hooks/useTextBarTop';

const at = (top: number) =>
  ({
    top,
    bottom: top,
    left: 0,
    right: 0,
    height: 0,
    width: 0,
    x: 0,
    y: top,
    toJSON: () => ({}),
  }) as DOMRect;

function Probe({ notice }: { notice: boolean }) {
  const footer = useRef<HTMLDivElement>(null);
  const top = useTextBarTop(footer);

  return (
    <div ref={footer} data-testid="footer" data-top={top}>
      {notice ? <div data-slot="configuration-changed" /> : null}
      <form data-slot="chat-input-form" />
    </div>
  );
}

describe('useTextBarTop', () => {
  afterEach(() => vi.restoreAllMocks());

  const place = () =>
    vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const slot = this.dataset.slot;
        if (slot === 'configuration-changed') return at(110);
        if (slot === 'chat-input-form') return at(150);
        return at(100);
      });

  it('starts the backdrop at the text bar', () => {
    place();
    const { getByTestId } = render(<Probe notice={false} />);
    expect(getByTestId('footer').dataset.top).toBe('50');
  });

  it('starts the backdrop at a notice above the text bar, so its text is not drawn over the thread', () => {
    place();
    const { getByTestId } = render(<Probe notice />);
    expect(getByTestId('footer').dataset.top).toBe('10');
  });
});
