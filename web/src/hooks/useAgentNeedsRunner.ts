import { usePlatformPool } from '@/hooks/usePlatformPool';
import { t } from '@/lib/i18n';

/** What starts an agent that has nowhere to run yet: a host, or the platform pool where the workspace can turn it on. */
export function useAgentNeedsRunner(slug: string, name: string): string {
  const platformPool = usePlatformPool(slug);

  return platformPool
    ? t('agents.agentHello.needsRunner', { name })
    : t('agents.agentHello.needsHost', { name });
}
