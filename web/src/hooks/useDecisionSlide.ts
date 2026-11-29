import { type RefObject, useLayoutEffect, useRef } from 'react';

import { canAnimate } from '@/lib/motion';

const SLIDE: KeyframeAnimationOptions = {
  duration: 360,
  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
};

const GAP = 24;

const lift = (leaving: HTMLElement): (() => void) => {
  leaving.style.setProperty('display', 'block', 'important');
  leaving.style.position = 'absolute';
  leaving.style.insetInline = '0';
  leaving.style.top = '0';
  leaving.inert = true;
  leaving.setAttribute('aria-hidden', 'true');

  return () => {
    for (const property of ['display', 'position', 'inset-inline', 'top']) {
      leaving.style.removeProperty(property);
    }
    leaving.inert = false;
    leaving.removeAttribute('aria-hidden');
  };
};

export function useDecisionSlide(
  place: number,
): RefObject<HTMLDivElement | null> {
  const stack = useRef<HTMLDivElement>(null);
  const was = useRef(place);

  useLayoutEffect(() => {
    const from = was.current;
    was.current = place;
    const box = stack.current;
    const leaving = box?.children[from];
    const coming = box?.children[place];

    if (
      from === place ||
      !canAnimate(box) ||
      !(leaving instanceof HTMLElement) ||
      !(coming instanceof HTMLElement)
    ) {
      return;
    }

    const land = lift(leaving);
    const before = leaving.offsetHeight;
    const after = coming.offsetHeight;

    if (before === 0 || after === 0) {
      land();
      return;
    }

    const forward = place > from;
    const distance = (forward ? before : after) + GAP;
    const away = forward ? -distance : distance;
    box.style.overflow = 'hidden';

    const moves = [
      // react-doctor-disable-next-line react-doctor/no-layout-property-animation
      box.animate({ height: [`${before}px`, `${after}px`] }, SLIDE),
      leaving.animate(
        {
          transform: ['translateY(0)', `translateY(${away}px)`],
          opacity: [1, 0],
        },
        SLIDE,
      ),
      coming.animate(
        {
          transform: [`translateY(${-away}px)`, 'translateY(0)'],
          opacity: [0, 1],
        },
        SLIDE,
      ),
    ];
    const settle = () => {
      land();
      box.style.removeProperty('overflow');
    };
    moves[0].finished.then(settle, settle);

    return () => {
      for (const move of moves) {
        move.cancel();
      }
    };
  }, [place]);

  return stack;
}
