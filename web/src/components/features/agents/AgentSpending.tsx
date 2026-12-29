import { useId } from 'react';

import { SettingInput } from '@/components/features/agents/SettingInput';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { useAgentSpending } from '@/hooks/api/useAgentSettings';
import { LONGEST_CEILING, parseCeiling, restText } from '@/lib/agent-settings';
import type { AgentSpendingResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { spentOn } from '@/lib/inbox';

type AgentSpendingProps = {
  agentId: string;
  paused: boolean;
  // In whole dollars, for a month.
  ceiling: number;
  // Without it, the ceiling only shows.
  onCeiling?: (monthlyCeiling: number) => void;
};

const spentText = ({ spent, estimated }: AgentSpendingResponseDto): string =>
  t(
    estimated
      ? 'agents.agentSettings.spentAbout'
      : 'agents.agentSettings.spent',
    { amount: spentOn(spent) },
  );

export function AgentSpending({
  agentId,
  paused,
  ceiling,
  onCeiling,
}: AgentSpendingProps) {
  const id = useId();
  const { data: spending, isError } = useAgentSpending(agentId);
  const rest = spending ? restText(spending, paused) : null;

  return (
    <SettingsSection
      title={t('agents.agentSettings.spending')}
      description={t('agents.agentSettings.spendingDescription')}
    >
      <SettingsRow
        label={t('agents.agentSettings.ceiling')}
        description={
          spending ? (
            <>
              <span className="block">{spentText(spending)}</span>
              {rest !== null && <span className="block">{rest}</span>}
            </>
          ) : isError ? (
            t('agents.agentSettings.spentUnknown')
          ) : (
            '\u00A0'
          )
        }
        htmlFor={onCeiling ? `${id}-ceiling` : undefined}
      >
        {onCeiling ? (
          <SettingInput
            id={`${id}-ceiling`}
            value={String(ceiling)}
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
          <span className="text-foreground text-sm">{`$${ceiling}`}</span>
        )}
      </SettingsRow>
    </SettingsSection>
  );
}
