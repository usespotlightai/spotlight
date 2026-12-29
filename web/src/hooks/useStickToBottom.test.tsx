import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SETTLE_MS, useStickToBottom } from '@/hooks/useStickToBottom';

let grow: () => void = () => {};
let observed: Element[] = [];

class GrowingObserver {
  constructor(callback: () => void) {
    grow = callback;
  }
  observe(target: Element) {
    observed.push(target);
  }
  unobserve() {}
  disconnect() {}
}

function Log({ sent = 0 }: { sent?: number }) {
  const scroller = useStickToBottom<HTMLDivElement>(sent);

  return (
    <div ref={scroller} data-testid="scroller">
      <div>
        <button type="button" aria-expanded={false}>
          Thought
        </button>
        <button type="button">Copy</button>
        <section data-decision>
          <button type="button">Dismiss</button>
        </section>
      </div>
    </div>
  );
}

const grown = (box: HTMLElement, height: number) => {
  Object.defineProperty(box, 'scrollHeight', {
    configurable: true,
    value: height,
  });
  grow();
};

beforeEach(() => {
  observed = [];
  vi.stubGlobal('ResizeObserver', GrowingObserver);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useStickToBottom', () => {
  it('follows the log as it grows', () => {
    render(<Log />);
    const box = screen.getByTestId('scroller');

    grown(box, 900);

    expect(box.scrollTop).toBe(900);
  });

  it('shows the top of a big new block instead of jumping past it', () => {
    vi.useFakeTimers();
    render(<Log />);
    act(() => {
      vi.advanceTimersByTime(SETTLE_MS);
    });
    const box = screen.getByTestId('scroller');
    Object.defineProperty(box, 'clientHeight', {
      configurable: true,
      value: 500,
    });
    const scrolled = vi.fn();
    box.scrollTo = scrolled as typeof box.scrollTo;
    grown(box, 900);
    box.scrollTop = 400;

    grown(box, 1300);

    expect(scrolled).toHaveBeenCalledWith(
      expect.objectContaining({ top: 700 }),
    );
    vi.useRealTimers();
  });

  it('stays at the newest message while an opened thread fills in', () => {
    render(<Log />);
    const box = screen.getByTestId('scroller');
    Object.defineProperty(box, 'clientHeight', {
      configurable: true,
      value: 500,
    });
    const scrolled = vi.fn();
    box.scrollTo = scrolled as typeof box.scrollTo;
    grown(box, 900);

    grown(box, 2000);

    expect(box.scrollTop).toBe(2000);
    expect(scrolled).not.toHaveBeenCalled();
  });

  it('keeps following when its own scroll lands after the log grew again', () => {
    render(<Log />);
    const box = screen.getByTestId('scroller');
    grown(box, 900);

    Object.defineProperty(box, 'scrollHeight', {
      configurable: true,
      value: 1400,
    });
    fireEvent.scroll(box);
    grow();

    expect(box.scrollTop).toBe(1400);
  });

  it('keeps following when the log shrinks and grows again at once, as when a message is sent', () => {
    render(<Log />);
    const box = screen.getByTestId('scroller');
    Object.defineProperty(box, 'clientHeight', {
      configurable: true,
      value: 500,
    });
    grown(box, 1400);

    // The browser moved it up while it was shorter.
    box.scrollTop = 800;
    Object.defineProperty(box, 'scrollHeight', {
      configurable: true,
      value: 1390,
    });
    fireEvent.scroll(box);
    grow();

    expect(box.scrollTop).toBe(1390);
  });

  it('goes back to the bottom when the box itself changes size', () => {
    render(<Log />);
    const box = screen.getByTestId('scroller');

    expect(observed).toContain(box);
  });

  it('stops following when the person scrolls up', () => {
    render(<Log />);
    const box = screen.getByTestId('scroller');
    grown(box, 900);

    box.scrollTop = 300;
    fireEvent.scroll(box);
    grown(box, 1400);

    expect(box.scrollTop).toBe(300);
  });

  it.each([
    ['wheel', (box: HTMLElement) => fireEvent.wheel(box)],
    ['touch', (box: HTMLElement) => fireEvent.touchMove(box)],
    ['key', (box: HTMLElement) => fireEvent.keyDown(box, { key: 'PageUp' })],
    [
      'scrollbar',
      (box: HTMLElement) =>
        fireEvent.pointerDown(box.parentElement ?? document.body),
    ],
  ])(
    'stops following when the person scrolls up by %s just as the log grew',
    (_by, moves) => {
      render(<Log />);
      const box = screen.getByTestId('scroller');
      grown(box, 1400);

      moves(box);
      box.scrollTop = 300;
      Object.defineProperty(box, 'scrollHeight', {
        configurable: true,
        value: 1420,
      });
      fireEvent.scroll(box);
      grow();

      expect(box.scrollTop).toBe(300);
    },
  );

  it('stays in place when a step is opened', () => {
    render(<Log />);
    const box = screen.getByTestId('scroller');
    grown(box, 900);

    fireEvent.click(screen.getByRole('button', { name: 'Thought' }));
    grown(box, 1400);

    expect(box.scrollTop).toBe(900);
  });

  it('keeps the decided card in place when the person decides', () => {
    render(<Log />);
    const box = screen.getByTestId('scroller');
    grown(box, 900);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    grown(box, 800);

    expect(box.scrollTop).toBe(900);
  });

  it('keeps following after a click on anything else', () => {
    render(<Log />);
    const box = screen.getByTestId('scroller');
    grown(box, 900);

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    grown(box, 1400);

    expect(box.scrollTop).toBe(1400);
  });

  it('goes to the bottom and follows again when a message is sent', () => {
    const { rerender } = render(<Log />);
    const box = screen.getByTestId('scroller');
    grown(box, 900);
    box.scrollTop = 100;
    fireEvent.scroll(box);

    grown(box, 1400);
    expect(box.scrollTop).toBe(100);

    rerender(<Log sent={1} />);
    expect(box.scrollTop).toBe(1400);

    grown(box, 1800);
    expect(box.scrollTop).toBe(1800);
  });
});
