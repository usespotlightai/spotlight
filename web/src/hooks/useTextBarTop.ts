import { type RefObject, useLayoutEffect, useState } from 'react';

const BACKED = [
  '[data-slot=chat-input-form]',
  '[data-slot=configuration-changed]',
  '[data-slot=run-not-started]',
].join(', ');

export function useTextBarTop(
  footer: RefObject<HTMLDivElement | null>,
): number {
  const [textBarTop, setTextBarTop] = useState(0);

  useLayoutEffect(() => {
    const element = footer.current;

    if (!element) {
      return;
    }

    const measure = () => {
      // The backdrop starts at the text bar, or at a notice above it, so
      // notice text never sits over the scrolled thread.
      const tops = [...element.querySelectorAll(BACKED)].map(
        (each) => each.getBoundingClientRect().top,
      );
      setTextBarTop(
        tops.length > 0
          ? Math.min(...tops) - element.getBoundingClientRect().top
          : 0,
      );
    };
    const resized = new ResizeObserver(measure);
    resized.observe(element);
    measure();

    return () => resized.disconnect();
  }, [footer]);

  return textBarTop;
}
