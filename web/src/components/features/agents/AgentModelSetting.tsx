import { AgentPicker } from '@/components/features/stations/AgentPicker';
import {
  type AgentChange,
  type AgentSettingsData,
  effortOf,
} from '@/lib/agent-settings';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type AgentModelSettingProps = {
  settings: AgentSettingsData;
  // Without it, it only shows.
  onChange?: (change: AgentChange) => void;
};

export function AgentModelSetting({
  settings,
  onChange,
}: AgentModelSettingProps) {
  if (!nonEmpty(settings.harness)) {
    return (
      <span className="text-muted-foreground text-sm">
        {t('agents.agentSettings.modelLater')}
      </span>
    );
  }

  return (
    <div className={onChange ? '-mx-2' : '-mx-2 @max-md/pane:mr-0'}>
      <AgentPicker
        harness={settings.harness}
        model={settings.model ?? ''}
        effort={settings.effort ?? ''}
        {...(onChange && {
          onHarness: (harness) =>
            onChange({ harness, model: null, effort: null }),
          onModel: (model) => onChange({ model: model || null }),
          onEffort: (effort) => onChange({ effort: effortOf(effort) }),
        })}
      />
    </div>
  );
}
