import { useId } from 'react';

import { AgentChoices } from '@/components/features/agents/AgentChoices';
import { AgentProfile } from '@/components/features/agents/AgentProfile';
import { AgentPromptSetting } from '@/components/features/agents/AgentPromptSetting';
import { AgentSpending } from '@/components/features/agents/AgentSpending';
import { IntegrationLogo } from '@/components/features/integrations/IntegrationLogo';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { ConfirmPopover } from '@/components/shared/ConfirmPopover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Switch } from '@/components/ui/switch';
import {
  type AgentChange,
  type AgentLine,
  type AgentSettingsData,
  type AgentTool,
  rightsOver,
} from '@/lib/agent-settings';
import { t } from '@/lib/i18n';
import type { TeamAgent } from '@/lib/team-agent';

type AgentSettingsProps = {
  agent: TeamAgent;
  settings: AgentSettingsData;
  admin: boolean;
  // The names of the other agents in the workspace.
  takenNames: readonly string[];
  tools: readonly AgentTool[];
  lines: readonly AgentLine[];
  onChange: (change: AgentChange) => void;
  onDelete: () => void;
};

export function AgentSettings({
  agent,
  settings,
  admin,
  takenNames,
  tools,
  lines,
  onChange,
  onDelete,
}: AgentSettingsProps) {
  const id = useId();
  const { describe, limit } = rightsOver(settings, admin);
  const note = settings.fromTerraform
    ? t('agents.agentSettings.fromTerraform')
    : admin
      ? null
      : t('agents.agentSettings.forAdmins');

  return (
    <ScrollArea
      className="min-h-0 min-w-0 flex-1"
      contentClassName="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-6 @xl/pane:px-8 @xl/pane:py-8"
    >
      {note !== null && <p className="text-muted-foreground text-sm">{note}</p>}

      <AgentProfile
        agent={agent}
        settings={settings}
        takenNames={takenNames}
        onChange={describe ? onChange : undefined}
      />

      <SettingsSection title={t('agents.agentSettings.prompt')}>
        {describe ? (
          <AgentPromptSetting
            agentId={agent.id}
            prompt={settings.prompt}
            onSave={(prompt) => onChange({ prompt })}
          />
        ) : (
          <p className="whitespace-pre-wrap break-words px-4 py-3 text-foreground text-sm leading-6">
            {settings.prompt}
          </p>
        )}
      </SettingsSection>

      <AgentChoices
        title={t('agents.agentSettings.tools')}
        choices={tools.map(({ logo, ...tool }) => ({
          ...tool,
          leading: <IntegrationLogo logo={logo} name="" />,
        }))}
        chosen={settings.tools}
        onChange={limit ? (next) => onChange({ tools: next }) : undefined}
        empty={t('agents.agentSettings.noTools')}
        none={t('agents.agentSettings.noToolsChosen')}
      />

      <AgentChoices
        title={t('agents.agentSettings.lines')}
        description={t('agents.agentSettings.linesDescription')}
        choices={lines}
        chosen={settings.lines}
        onChange={limit ? (next) => onChange({ lines: next }) : undefined}
        empty={t('agents.agentSettings.noLines')}
        none={t('agents.agentSettings.noLinesChosen')}
      />

      <AgentSpending
        settings={settings}
        onCeiling={
          limit ? (monthlyCeiling) => onChange({ monthlyCeiling }) : undefined
        }
      />

      <SettingsSection>
        <SettingsRow
          label={t('agents.agentSettings.pause')}
          description={t('agents.agentSettings.pauseDescription')}
          htmlFor={`${id}-pause`}
        >
          <Switch
            id={`${id}-pause`}
            checked={settings.paused}
            onCheckedChange={(paused) => onChange({ paused })}
          />
        </SettingsRow>

        {limit && (
          <SettingsRow
            label={t('agents.agentSettings.delete')}
            description={t('agents.agentSettings.deleteDescription')}
          >
            <ConfirmPopover
              label={t('agents.agentSettings.deleteConfirm')}
              triggerAriaLabel={t('agents.agentSettings.deleteNamed', {
                name: agent.name,
              })}
              pendingLabel={t('agents.agentSettings.deleting')}
              pending={false}
              title={t('agents.agentSettings.deleteTitle', {
                name: agent.name,
              })}
              body={t('agents.agentSettings.deleteBody')}
              confirmLabel={t('agents.agentSettings.deleteConfirm')}
              onConfirm={onDelete}
              failure={null}
            />
          </SettingsRow>
        )}
      </SettingsSection>
    </ScrollArea>
  );
}
