import { FlaskConical } from 'lucide-react';

import { EmptyFrame } from '@/components/shared/EmptyFrame';
import { EmptyState } from '@/components/shared/EmptyState';
import { ButtonLink } from '@/components/ui/button-link';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { linePath, teamPath } from '@/lib/team';

type NoCandidatesProps = {
  slug: string;
  teamId: string;
  lineId: string | null;
};

export function NoCandidates({ slug, teamId, lineId }: NoCandidatesProps) {
  return (
    <EmptyFrame>
      <EmptyState
        icon={FlaskConical}
        title={t('insights.noCandidates.noCandidatesReplayedInThis')}
        action={
          <ButtonLink
            to={
              nonEmpty(lineId)
                ? linePath(slug, teamId, lineId)
                : teamPath(slug, teamId)
            }
            variant="outline"
          >
            {nonEmpty(lineId)
              ? t('insights.noCandidates.openTheLine')
              : t('insights.noCandidates.openTheTeamsLines')}
          </ButtonLink>
        }
      >
        {t('insights.noCandidates.spotlightReplaysTheCandidatesOf')}
      </EmptyState>
    </EmptyFrame>
  );
}
