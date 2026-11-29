import { Binoculars } from 'lucide-react';

import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { DecisionTitle } from '@/components/shared/DecisionTitle';
import { IconLink } from '@/components/shared/IconLink';
import {
  DISAGREEMENT_STATUSES,
  type DisagreementCardState,
  OPEN_THE_TRACE,
  SENDING_ANSWER,
} from '@/lib/judge-disagreement';

type DisagreementCardHeaderProps = {
  state: DisagreementCardState;
  title: string;
  sending: boolean;
  trace: string;
};

export function DisagreementCardHeader({
  state,
  title,
  sending,
  trace,
}: DisagreementCardHeaderProps) {
  return (
    <DecisionHeader
      title={
        <DecisionTitle status={DISAGREEMENT_STATUSES[state]}>
          {title}
        </DecisionTitle>
      }
      trailing={
        <div className="flex shrink-0 items-center gap-2">
          {state === 'open' && (
            <span
              role="status"
              aria-live="polite"
              className="text-muted-foreground text-xs empty:hidden"
            >
              {sending ? SENDING_ANSWER : null}
            </span>
          )}
          <IconLink to={trace} label={OPEN_THE_TRACE}>
            <Binoculars aria-hidden />
          </IconLink>
        </div>
      }
    />
  );
}
