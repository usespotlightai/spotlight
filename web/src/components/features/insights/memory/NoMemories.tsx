import { Spool } from 'lucide-react';

import { EmptyFrame } from '@/components/shared/EmptyFrame';
import { EmptyState } from '@/components/shared/EmptyState';
import { ButtonLink } from '@/components/ui/button-link';
import { t } from '@/lib/i18n';
import { teamSectionPath } from '@/lib/team';

export function NoMemories({ slug, teamId }: { slug: string; teamId: string }) {
  return (
    <EmptyFrame>
      <EmptyState
        icon={Spool}
        title={t('insights.noMemories.noMemoriesYet')}
        action={
          <ButtonLink
            to={teamSectionPath(slug, teamId, 'memory')}
            variant="outline"
          >
            {t('insights.noMemories.openTheTeamsMemory')}
          </ButtonLink>
        }
      >
        {t('insights.noMemories.memoryUseAndRunOutcomes')}
      </EmptyState>
    </EmptyFrame>
  );
}
