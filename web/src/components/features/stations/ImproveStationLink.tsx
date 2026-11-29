import { MousePointer2 } from 'lucide-react';

import { ButtonLink } from '@/components/ui/button-link';
import type { TargetStation } from '@/lib/chat';
import { nonEmpty } from '@/lib/non-empty';
import { teamSectionPath } from '@/lib/team';

type ImproveStationLinkProps = {
  slug: string;
  teamId: string;
  targetStation: TargetStation;
  label?: string;
  prompt?: string;
  className?: string;
};

export function ImproveStationLink({
  slug,
  teamId,
  targetStation,
  label = 'Ask the agent',
  prompt,
  className,
}: ImproveStationLinkProps) {
  return (
    <ButtonLink
      to={teamSectionPath(slug, teamId, 'agent')}
      state={{
        targetStation,
        ...(nonEmpty(prompt) ? { prompt } : {}),
      }}
      variant="outline"
      className={className}
    >
      <MousePointer2 aria-hidden />
      {label}
    </ButtonLink>
  );
}
