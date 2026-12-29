import { AgentSettings } from '@/components/features/agents/AgentSettings';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { IconRowSkeleton } from '@/components/shared/skeleton/IconRowSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { useAgentSettings } from '@/hooks/api/useAgentSettings';
import { t } from '@/lib/i18n';
import { failed } from '@/lib/query';

const COLUMN =
  'mx-auto flex w-full min-w-0 max-w-3xl flex-1 flex-col px-4 py-6 @xl/pane:px-8 @xl/pane:py-8';

type AgentSettingsPaneProps = { slug: string; agentId: string };

export function AgentSettingsPane({ slug, agentId }: AgentSettingsPaneProps) {
  const settings = useAgentSettings(agentId);

  if (settings.data) {
    return <AgentSettings slug={slug} settings={settings.data} />;
  }

  if (failed(settings)) {
    return (
      <div className={COLUMN}>
        <CouldNotLoad
          what={t('agents.agentSettings.loadErrorSubject')}
          retrying={settings.isFetching}
          onRetry={() => void settings.refetch()}
        />
      </div>
    );
  }

  return (
    <LoadingStatus label={t('agents.agentSettings.loading')} className={COLUMN}>
      <IconRowSkeleton nameWidth="w-16" aboutWidth="w-32" />
      <IconRowSkeleton nameWidth="w-20" aboutWidth="w-44" />
      <IconRowSkeleton nameWidth="w-24" aboutWidth="w-36" />
    </LoadingStatus>
  );
}
