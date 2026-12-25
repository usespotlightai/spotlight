import { Wrench } from 'lucide-react';

import { EmptyFrame } from '@/components/shared/EmptyFrame';
import { EmptyState } from '@/components/shared/EmptyState';
import { ButtonLink } from '@/components/ui/button-link';
import { t } from '@/lib/i18n';
import { teamSettingsPath } from '@/lib/settings';

type NoToolsUsedProps = {
  slug: string;
  teamId: string;
};

export function NoToolsUsed({ slug, teamId }: NoToolsUsedProps) {
  return (
    <EmptyFrame>
      <EmptyState
        icon={Wrench}
        title={t('insights.noToolsUsed.noSkillsOrMCPServers')}
        action={
          <ButtonLink
            to={teamSettingsPath(slug, teamId, 'skills')}
            variant="outline"
          >
            {t('insights.noToolsUsed.seeTheTeamsSkills')}
          </ButtonLink>
        }
      >
        {t('insights.noToolsUsed.skillReadsAndMCPServer')}
      </EmptyState>
    </EmptyFrame>
  );
}
