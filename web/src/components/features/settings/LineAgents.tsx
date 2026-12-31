import { DefaultAgentPicker } from '@/components/features/settings/DefaultAgentPicker';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { useAgents } from '@/hooks/api/useAgents';
import { useChooseDefaultAgent } from '@/hooks/api/useChooseDefaultAgent';
import { useLines } from '@/hooks/api/useLines';
import type { LineResponseDto, TeamAgentResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { failed } from '@/lib/query';

type LineAgentsProps = {
  slug: string | undefined;
  teamId: string;
  admin: boolean;
};

const noteOn = (
  { defaultAgent, source }: LineResponseDto,
  agents: readonly TeamAgentResponseDto[],
): string | undefined => {
  if (
    defaultAgent !== null &&
    !agents.some((agent) => agent.key === defaultAgent)
  ) {
    return source
      ? t('settings.lineAgents.unknownInTerraform', { agent: defaultAgent })
      : t('settings.lineAgents.unknown', { agent: defaultAgent });
  }

  return source ? t('settings.lineAgents.fromTerraform') : undefined;
};

const knowsItsAgent = (line: LineResponseDto): boolean =>
  'defaultAgent' in line;

/** Which agent looks after the new tasks of each line. It shows nothing for a team that has no agents. */
export function LineAgents({ slug, teamId, admin }: LineAgentsProps) {
  const listed = useLines(teamId);
  const known = useAgents(slug);
  const choosing = useChooseDefaultAgent(teamId);

  if (failed(listed) || failed(known)) {
    return (
      <SettingsSection title={t('settings.lineAgents.title')}>
        <CouldNotLoad
          what={t('settings.lineAgents.loadErrorSubject')}
          retrying={listed.isFetching || known.isFetching}
          onRetry={() => {
            void listed.refetch();
            void known.refetch();
          }}
          className="items-start px-4 py-3"
        />
      </SettingsSection>
    );
  }

  const lines = listed.data ?? [];
  const agents = known.data?.filter((agent) => agent.teamId === teamId) ?? [];
  const none =
    agents.length === 0 && lines.every((line) => line.defaultAgent === null);

  if (
    !known.data ||
    lines.length === 0 ||
    none ||
    !lines.every(knowsItsAgent)
  ) {
    return null;
  }

  return (
    <SettingsSection
      title={t('settings.lineAgents.title')}
      description={
        admin
          ? t('settings.lineAgents.descriptionForAdmins')
          : t('settings.lineAgents.description')
      }
      listLabel={t('settings.lineAgents.title')}
    >
      {lines.map((line) => (
        <li key={line.id}>
          <SettingsRow label={line.name} description={noteOn(line, agents)}>
            <DefaultAgentPicker
              line={line.name}
              agents={agents}
              chosen={line.defaultAgent}
              onChoose={
                admin && !line.source
                  ? (agent) => choosing.mutate({ lineId: line.id, agent })
                  : undefined
              }
            />
          </SettingsRow>
        </li>
      ))}
    </SettingsSection>
  );
}
