import { type RefObject, useLayoutEffect, useRef, useState } from 'react';

import { motionRuns } from '@/lib/motion';

const ROLL: KeyframeAnimationOptions = {
  duration: 350,
  easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
  fill: 'forwards',
};

type Roll = {
  column: RefObject<HTMLSpanElement | null>;
  from: number | null;
};

export function useRoll(value: number): Roll {
  const [settled, setSettled] = useState(value);
  const column = useRef<HTMLSpanElement>(null);
  const down = value < settled;

  useLayoutEffect(() => {
    const roll = column.current?.animate(
      {
        transform: down
          ? ['translateY(-50%)', 'translateY(0)']
          : ['translateY(0)', 'translateY(-50%)'],
      },
      ROLL,
    );
    roll?.finished.then(
      () => setSettled(value),
      () => {},
    );

    return () => roll?.cancel();
  }, [value, down]);

  return {
    column,
    from: settled === value || !motionRuns() ? null : settled,
  };
}
