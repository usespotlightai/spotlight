import { EmptyFrame } from '@/components/shared/EmptyFrame';
import { EmptyState } from '@/components/shared/EmptyState';
import { McpLogo } from '@/components/shared/icons';
import { t } from '@/lib/i18n';

export function NoMcpServers() {
  return (
    <EmptyFrame className="py-6">
      <EmptyState
        icon={McpLogo}
        title={t('insights.noMcpServers.noMCPServersCalled')}
      >
        {t('insights.noMcpServers.mcpServerCallsShowHere')}
      </EmptyState>
    </EmptyFrame>
  );
}
