import { MousePointer2 } from 'lucide-react';

import { ButtonLink } from '@/components/ui/button-link';
import type { ButtonVariantProps } from '@/components/ui/button-variants';
import type { TargetStation } from '@/lib/chat';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { teamSectionPath } from '@/lib/team';

type ImproveStationLinkProps = {
  slug: string;
  teamId: string;
  targetStation: TargetStation;
  label?: string;
  prompt?: string;
  variant?: ButtonVariantProps['variant'];
  className?: string;
};

export function ImproveStationLink({
  slug,
  teamId,
  targetStation,
  label = t('stations.improveStationLink.askTheAgent'),
  prompt,
  variant = 'outline',
  className,
}: ImproveStationLinkProps) {
  return (
    <ButtonLink
      to={teamSectionPath(slug, teamId, 'agent')}
      state={{
        targetStation,
        ...(nonEmpty(prompt) ? { prompt } : {}),
      }}
      variant={variant}
      className={className}
    >
      <MousePointer2 aria-hidden />
      {label}
    </ButtonLink>
  );
}
