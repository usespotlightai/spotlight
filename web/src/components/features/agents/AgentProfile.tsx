import { useId } from 'react';

import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { AgentLookSetting } from '@/components/features/agents/AgentLookSetting';
import { AgentModelSetting } from '@/components/features/agents/AgentModelSetting';
import { SettingInput } from '@/components/features/agents/SettingInput';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import {
  LONGEST_AGENT_NAME,
  LONGEST_AGENT_ROLE,
  nameReserved,
  nameTaken,
  sanitizeAgentName,
} from '@/lib/agent-draft';
import { avatarOf, lookOf } from '@/lib/agent-response';
import { type AgentChange, type AgentSettingsData } from '@/lib/agent-settings';
import { t } from '@/lib/i18n';

const VALUE = 'break-words text-foreground text-sm';

const problemWithName = (
  name: string,
  takenNames: readonly string[],
): string | null => {
  if (nameReserved(name)) {
    return t('agents.agentDraftFields.reserved', { name });
  }

  return nameTaken(name, takenNames)
    ? t('agents.agentDraftFields.taken', { name })
    : null;
};

type AgentProfileProps = {
  settings: AgentSettingsData;
  takenNames: readonly string[];
  // Without it, it only shows.
  onChange?: (change: AgentChange) => void;
};

export function AgentProfile({
  settings,
  takenNames,
  onChange,
}: AgentProfileProps) {
  const id = useId();
  const look = lookOf(settings.avatar);

  return (
    <SettingsSection>
      <SettingsRow label={t('agents.agentDraftFields.look')}>
        {onChange ? (
          <AgentLookSetting
            name={settings.name}
            look={look}
            onChange={(next) => onChange({ avatar: avatarOf(next) })}
          />
        ) : (
          <AgentAvatar look={look} still className="size-8" />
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
            value={settings.name}
            required
            sanitize={sanitizeAgentName}
            problemWith={(name) => problemWithName(name, takenNames)}
            maxLength={LONGEST_AGENT_NAME}
            className="w-64 @max-md/pane:w-full"
            onSave={(name) => onChange({ name })}
          />
        ) : (
          <span className={VALUE}>{settings.name}</span>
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
            value={settings.role}
            maxLength={LONGEST_AGENT_ROLE}
            placeholder={t('agents.newAgentDialog.rolePlaceholder')}
            className="w-64 @max-md/pane:w-full"
            onSave={(role) => onChange({ role })}
          />
        ) : (
          <span className={VALUE}>{settings.role}</span>
        )}
      </SettingsRow>

      <SettingsRow label={t('agents.agentSettings.model')} stack>
        <AgentModelSetting settings={settings} onChange={onChange} />
      </SettingsRow>
    </SettingsSection>
  );
}
