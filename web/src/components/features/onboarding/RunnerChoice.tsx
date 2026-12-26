import { Box, Server } from 'lucide-react';

import { StatusDot } from '@/components/features/runners/StatusDot';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { RowIcon } from '@/components/shared/RowIcon';
import { ButtonLink } from '@/components/ui/button-link';
import { useRunners } from '@/hooks/api/useRunners';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import type { PlatformPool } from '@/hooks/usePlatformPool';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { isAdmin } from '@/lib/role';
import { addHostPath, onlineCount } from '@/lib/runner';

type RunnerChoiceProps = {
  slug: string;
  platformPool: PlatformPool;
};

// The two ways to run agents. They add to each other: the platform pool takes only what no host fits.
export function RunnerChoice({ slug, platformPool }: RunnerChoiceProps) {
  const { data: fleet } = useRunners(slug);
  const { data: workspace } = useWorkspace(slug);
  const adds = workspace ? isAdmin(workspace.role) : false;
  const turnsOn = nonEmpty(platformPool.path);
  const poolOff = fleet?.platformPoolOn === false;
  const online = fleet ? onlineCount(fleet) : 0;

  return (
    <div className="flex flex-col gap-2">
      <SettingsSection>
        <SettingsRow
          stack
          leading={<RowIcon icon={Box} />}
          label={platformPool.name}
          description={platformPool.description}
        >
          {fleet?.platformPoolOn ? (
            <StatusDot tone="busy">{t('onboarding.runnerChoice.on')}</StatusDot>
          ) : (
            poolOff &&
            turnsOn && (
              <ButtonLink
                to={platformPool.path}
                aria-label={t('onboarding.runnerChoice.turnOnNamed', {
                  name: platformPool.name,
                })}
              >
                {t('onboarding.runnerChoice.turnOn')}
              </ButtonLink>
            )
          )}
        </SettingsRow>
        <SettingsRow
          stack
          leading={<RowIcon icon={Server} />}
          label={t('onboarding.runnerChoice.hosts')}
          description={t('onboarding.runnerChoice.hostsDescription')}
        >
          {online > 0 ? (
            <StatusDot tone="busy">
              {t('onboarding.runnerChoice.hostsOnline', { online })}
            </StatusDot>
          ) : (
            adds && (
              <ButtonLink to={addHostPath(slug)} variant="outline">
                {t('onboarding.runnerChoice.addHost')}
              </ButtonLink>
            )
          )}
        </SettingsRow>
      </SettingsSection>
      {workspace && poolOff && !turnsOn && (
        <p className="text-muted-foreground text-sm">
          {adds || online > 0
            ? t('onboarding.runnerChoice.askForPool', {
                name: platformPool.name,
              })
            : t('onboarding.runnerChoice.askAdmin')}
        </p>
      )}
    </div>
  );
}
