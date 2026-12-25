import { useLocation, useParams } from 'react-router';

import { SettingsEmpty } from '@/components/features/settings/SettingsEmpty';
import { SettingsPage } from '@/components/features/settings/SettingsPage';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { TeamSkillRow } from '@/components/features/skills/TeamSkillRow';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { IconRowSkeleton } from '@/components/shared/skeleton/IconRowSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { TerraformResourceLink } from '@/components/shared/TerraformResourceLink';
import { Translated } from '@/components/shared/Translated';
import { useTeamSkills } from '@/hooks/api/useTeamSkills';
import { useScrollToHash } from '@/hooks/useScrollToHash';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { pointedSkill } from '@/lib/skills';

export function TeamSkills() {
  const { teamId } = useParams();
  const skills = useTeamSkills(teamId);
  const { hash } = useLocation();
  const pointed = pointedSkill(hash);

  useScrollToHash(Boolean(skills.data));

  if (!nonEmpty(teamId)) {
    return null;
  }

  const listed = skills.data?.skills ?? [];

  return (
    <SettingsPage
      title={t('pages.teamSkills.skills')}
      description={t('pages.teamSkills.skillReusableInstructionsAndContext')}
    >
      {loading(skills) && (
        <SettingsSection>
          <LoadingStatus label={t('pages.teamSkills.loadingTheSkills')}>
            <IconRowSkeleton nameWidth="w-28" aboutWidth="w-48" />
          </LoadingStatus>
        </SettingsSection>
      )}

      {failed(skills) && (
        <SettingsSection>
          <CouldNotLoad
            what={t('pages.teamSkills.skills')}
            retrying={skills.isFetching}
            onRetry={() => void skills.refetch()}
            className="items-start px-4 py-3"
          />
        </SettingsSection>
      )}

      {skills.data?.skills.length === 0 && (
        <SettingsEmpty>
          <Translated
            message="pages.teamSkills.noSkills"
            parts={{ resource: <TerraformResourceLink resource="skill" /> }}
          />
        </SettingsEmpty>
      )}

      {listed.length > 0 && (
        <SettingsSection>
          {listed.map((skill) => (
            <TeamSkillRow
              key={skill.key}
              skill={skill}
              pointed={skill.key === pointed}
            />
          ))}
        </SettingsSection>
      )}
    </SettingsPage>
  );
}
