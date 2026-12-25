import { ChevronDown, ChevronUp } from 'lucide-react';

import { IconAction } from '@/components/shared/IconAction';
import { RollingNumber } from '@/components/shared/RollingNumber';
import { Translated } from '@/components/shared/Translated';
import { t } from '@/lib/i18n';

type DecisionPagerProps = {
  place: number;
  count: number;
  onStep: (by: 1 | -1) => void;
};

export function DecisionPager({ place, count, onStep }: DecisionPagerProps) {
  return (
    <span className="flex items-center text-muted-foreground text-xs tabular-nums">
      <IconAction
        label={t('shared.decisionPager.previous')}
        disabled={place === 0}
        onClick={() => onStep(-1)}
      >
        <ChevronUp />
      </IconAction>
      <span>
        <Translated
          message="shared.decisionPager.placeOfTotal"
          values={{ total: count }}
          parts={{ place: <RollingNumber value={place + 1} /> }}
        />
      </span>
      <IconAction
        label={t('shared.decisionPager.next')}
        disabled={place === count - 1}
        onClick={() => onStep(1)}
      >
        <ChevronDown />
      </IconAction>
    </span>
  );
}
