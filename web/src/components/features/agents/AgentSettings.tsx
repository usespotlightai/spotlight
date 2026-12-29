import { useId } from 'react';

import { AgentChoices } from '@/components/features/agents/AgentChoices';
import { AgentProfile } from '@/components/features/agents/AgentProfile';
import { AgentPromptSetting } from '@/components/features/agents/AgentPromptSetting';
import { AgentSpending } from '@/components/features/agents/AgentSpending';
import { DeleteAgentSetting } from '@/components/features/agents/DeleteAgentSetting';
import { IntegrationLogo } from '@/components/features/integrations/IntegrationLogo';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Switch } from '@/components/ui/switch';
import { useAgents } from '@/hooks/api/useAgents';
import { useChangeAgent } from '@/hooks/api/useChangeAgent';
import { useConfiguration } from '@/hooks/api/useConfiguration';
import { useLines } from '@/hooks/api/useLines';
import { usePauseAgent } from '@/hooks/api/usePauseAgent';
import {
  type AgentChange,
  type AgentSettingsData,
  integrationsIn,
  toolChoices,
  toolsWith,
} from '@/lib/agent-settings';
import { t } from '@/lib/i18n';

type AgentSettingsProps = {
  slug: string;
  settings: AgentSettingsData;
};

const noteOn = ({ managedBy, rights }: AgentSettingsData): string | null => {
  if (managedBy === 'terraform') {
    return t('agents.agentSettings.fromTerraform');
  }

  return rights.limits ? null : t('agents.agentSettings.forAdmins');
};

/** How an agent works, and what it can reach and spend. Each change saves at once. */
export function AgentSettings({ slug, settings }: AgentSettingsProps) {
  const id = useId();
  const { id: agentId, teamId, rights, tasks, tools } = settings;
  const { data: agents = [] } = useAgents(slug);
  const { data: lines } = useLines(teamId);
  const { data: configuration } = useConfiguration(teamId);
  const changing = useChangeAgent();
  const pausing = usePauseAgent();
  const change = (next: AgentChange) =>
    changing.mutate({ agentId, change: next });
  const note = noteOn(settings);

  return (
    <ScrollArea
      className="min-h-0 min-w-0 flex-1"
      contentClassName="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-6 @xl/pane:px-8 @xl/pane:py-8"
    >
      {note !== null && <p className="text-muted-foreground text-sm">{note}</p>}

      <AgentProfile
        settings={settings}
        takenNames={agents
          .filter((each) => each.id !== agentId)
          .map((each) => each.name)}
        onChange={rights.describes ? change : undefined}
      />

      <SettingsSection title={t('agents.agentSettings.prompt')}>
        {rights.describes ? (
          <AgentPromptSetting
            agentId={agentId}
            prompt={settings.prompt}
            onSave={(prompt, onSaved) =>
              changing.mutate(
                { agentId, change: { prompt } },
                { onSuccess: onSaved },
              )
            }
          />
        ) : (
          <p className="whitespace-pre-wrap break-words px-4 py-3 text-foreground text-sm leading-6">
            {settings.prompt}
          </p>
        )}
      </SettingsSection>

      {configuration && (
        <AgentChoices
          title={t('agents.agentSettings.tools')}
          choices={toolChoices(configuration.integrations, tools).map(
            ({ logo, ...tool }) => ({
              ...tool,
              leading: <IntegrationLogo logo={logo} name="" />,
            }),
          )}
          chosen={integrationsIn(tools)}
          onChange={
            rights.limits
              ? (chosen) => change({ tools: toolsWith(tools, chosen) })
              : undefined
          }
          empty={t('agents.agentSettings.noTools')}
          none={t('agents.agentSettings.noToolsChosen')}
        />
      )}

      {lines && (
        <AgentChoices
          title={t('agents.agentSettings.lines')}
          description={t('agents.agentSettings.linesDescription')}
          choices={lines.map((line) => ({ id: line.key, name: line.name }))}
          chosen={tasks.lines}
          onChange={
            rights.limits ? (next) => change({ lines: next }) : undefined
          }
          empty={t('agents.agentSettings.noLines')}
          none={t('agents.agentSettings.noLinesChosen')}
        />
      )}

      <AgentSpending
        agentId={agentId}
        paused={settings.paused}
        ceiling={settings.monthlyCeiling}
        onCeiling={
          rights.limits
            ? (monthlyCeiling) => change({ monthlyCeiling })
            : undefined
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
            disabled={!rights.pauses}
            onCheckedChange={(paused) => pausing.mutate({ agentId, paused })}
          />
        </SettingsRow>

        {rights.limits && (
          <DeleteAgentSetting
            slug={slug}
            agentId={agentId}
            name={settings.name}
          />
        )}
      </SettingsSection>
    </ScrollArea>
  );
}
