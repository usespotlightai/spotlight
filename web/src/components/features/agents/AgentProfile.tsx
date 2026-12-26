import { useId } from 'react';

import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { AgentLookSetting } from '@/components/features/agents/AgentLookSetting';
import { SettingInput } from '@/components/features/agents/SettingInput';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { AgentPicker } from '@/components/features/stations/AgentPicker';
import {
  LONGEST_AGENT_NAME,
  LONGEST_AGENT_ROLE,
  nameTaken,
  sanitizeAgentName,
} from '@/lib/agent-draft';
import type { AgentChange, AgentSettingsData } from '@/lib/agent-settings';
import { t } from '@/lib/i18n';
import type { TeamAgent } from '@/lib/team-agent';

const VALUE = 'break-words text-foreground text-sm';

type AgentProfileProps = {
  agent: TeamAgent;
  settings: AgentSettingsData;
  takenNames: readonly string[];
  // Without it, it only shows.
  onChange?: (change: AgentChange) => void;
};

export function AgentProfile({
  agent,
  settings,
  takenNames,
  onChange,
}: AgentProfileProps) {
  const id = useId();

  return (
    <SettingsSection>
      <SettingsRow label={t('agents.agentDraftFields.look')}>
        {onChange ? (
          <AgentLookSetting
            name={agent.name}
            look={agent.look}
            onChange={(look) => onChange({ look })}
          />
        ) : (
          <AgentAvatar look={agent.look} still className="size-8" />
        )}
      </SettingsRow>

      <SettingsRow
        label={t('agents.agentDraftFields.name')}
        htmlFor={onChange ? `${id}-name` : undefined}
        stack
      >
        {onChange ? (
          <SettingInput
            id={`${id}-name`}
            value={agent.name}
            required
            sanitize={sanitizeAgentName}
            problemWith={(name) =>
              nameTaken(name, takenNames)
                ? t('agents.agentDraftFields.taken', { name })
                : null
            }
            maxLength={LONGEST_AGENT_NAME}
            className="w-64 @max-md/pane:w-full"
            onSave={(name) => onChange({ name })}
          />
        ) : (
          <span className={VALUE}>{agent.name}</span>
        )}
      </SettingsRow>

      <SettingsRow
        label={t('agents.agentsPage.role')}
        htmlFor={onChange ? `${id}-role` : undefined}
        stack
      >
        {onChange ? (
          <SettingInput
            id={`${id}-role`}
            value={agent.role}
            maxLength={LONGEST_AGENT_ROLE}
            placeholder={t('agents.newAgentDialog.rolePlaceholder')}
            className="w-64 @max-md/pane:w-full"
            onSave={(role) => onChange({ role })}
          />
        ) : (
          <span className={VALUE}>{agent.role}</span>
        )}
      </SettingsRow>

      <SettingsRow label={t('agents.agentSettings.model')} stack>
        <div className={onChange ? '-mx-2' : '-mx-2 @max-md/pane:mr-0'}>
          <AgentPicker
            harness={settings.harness}
            model={settings.model}
            effort={settings.effort}
            onHarness={
              onChange
                ? (harness) => onChange({ harness, model: '', effort: '' })
                : undefined
            }
            onModel={onChange ? (model) => onChange({ model }) : undefined}
            onEffort={onChange ? (effort) => onChange({ effort }) : undefined}
          />
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}
