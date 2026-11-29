import { ChevronDown, ChevronUp } from 'lucide-react';

import { IconAction } from '@/components/shared/IconAction';
import { RollingNumber } from '@/components/shared/RollingNumber';

type DecisionPagerProps = {
  place: number;
  count: number;
  onStep: (by: 1 | -1) => void;
};

export function DecisionPager({ place, count, onStep }: DecisionPagerProps) {
  return (
    <span className="flex items-center text-muted-foreground text-xs tabular-nums">
      <IconAction
        label="Previous"
        disabled={place === 0}
        onClick={() => onStep(-1)}
      >
        <ChevronUp />
      </IconAction>
      <span>
        <RollingNumber value={place + 1} />
        {` of ${count}`}
      </span>
      <IconAction
        label="Next"
        disabled={place === count - 1}
        onClick={() => onStep(1)}
      >
        <ChevronDown />
      </IconAction>
    </span>
  );
}
