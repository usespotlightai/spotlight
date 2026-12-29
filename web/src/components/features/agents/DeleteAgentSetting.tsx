import { useNavigate } from 'react-router';

import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { ConfirmPopover } from '@/components/shared/ConfirmPopover';
import { useDeleteAgent } from '@/hooks/api/useDeleteAgent';
import { t } from '@/lib/i18n';
import { agentsPath } from '@/lib/team-agent';

type DeleteAgentSettingProps = {
  slug: string;
  agentId: string;
  name: string;
};

export function DeleteAgentSetting({
  slug,
  agentId,
  name,
}: DeleteAgentSettingProps) {
  const navigate = useNavigate();
  const deleting = useDeleteAgent();

  return (
    <SettingsRow
      label={t('agents.agentSettings.delete')}
      description={t('agents.agentSettings.deleteDescription')}
    >
      <ConfirmPopover
        label={t('agents.agentSettings.deleteConfirm')}
        triggerAriaLabel={t('agents.agentSettings.deleteNamed', { name })}
        pendingLabel={t('agents.agentSettings.deleting')}
        pending={deleting.isPending}
        title={t('agents.agentSettings.deleteTitle', { name })}
        body={t('agents.agentSettings.deleteBody')}
        confirmLabel={t('agents.agentSettings.delete')}
        failure={deleting.error?.message ?? null}
        onConfirm={() =>
          deleting.mutate(
            { slug, agentId },
            {
              onSuccess: () =>
                void navigate(agentsPath(slug), { replace: true }),
            },
          )
        }
      />
    </SettingsRow>
  );
}
