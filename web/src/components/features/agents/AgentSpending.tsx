import { useId } from 'react';

import { SettingInput } from '@/components/features/agents/SettingInput';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import {
  type AgentSettingsData,
  LONGEST_CEILING,
  parseCeiling,
} from '@/lib/agent-settings';
import { t } from '@/lib/i18n';
import { spentOn } from '@/lib/inbox';

type AgentSpendingProps = {
  settings: AgentSettingsData;
  // Without it, the ceiling only shows.
  onCeiling?: (monthlyCeiling: number) => void;
};

export function AgentSpending({ settings, onCeiling }: AgentSpendingProps) {
  const id = useId();

  return (
    <SettingsSection
      title={t('agents.agentSettings.spending')}
      description={t('agents.agentSettings.spendingDescription')}
    >
      <SettingsRow
        label={t('agents.agentSettings.ceiling')}
        description={t('agents.agentSettings.spent', {
          amount: spentOn(settings.spentThisMonth),
        })}
        htmlFor={onCeiling ? `${id}-ceiling` : undefined}
      >
        {onCeiling ? (
          <SettingInput
            id={`${id}-ceiling`}
            value={String(settings.monthlyCeiling)}
            required
            prefix="$"
            inputMode="numeric"
            problemWith={(text) =>
              parseCeiling(text) === null
                ? t('agents.agentSettings.ceilingProblem')
                : null
            }
            maxLength={LONGEST_CEILING}
            className="w-28"
            onSave={(text) => {
              const monthlyCeiling = parseCeiling(text);

              if (monthlyCeiling !== null) {
                onCeiling(monthlyCeiling);
              }
            }}
          />
        ) : (
          <span className="text-foreground text-sm">{`$${settings.monthlyCeiling}`}</span>
        )}
      </SettingsRow>
    </SettingsSection>
  );
}
