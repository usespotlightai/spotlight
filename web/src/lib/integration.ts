import type {
  IntegrationViewResponseDto,
  MemberResponseDto,
  MyConnectionResponseDto,
  PersonConnectionResponseDto,
} from '@/lib/api';
import { toolsCounted } from '@/lib/api-spec';
import { t } from '@/lib/i18n';
import { listWithCommaOf } from '@/lib/list-format';
import { nonEmpty } from '@/lib/non-empty';

export type Integration = IntegrationViewResponseDto;

export type MyConnection = MyConnectionResponseDto;

export const actsAsEachPerson = (integration: Integration): boolean =>
  integration.actsAs === 'requester';

export const usesTeamAccount = (integration: Integration): boolean =>
  integration.connectionStatus !== 'not-required';

const formatTools = ({ spec }: Integration): string | null => {
  if (spec === null || nonEmpty(spec.problem)) {
    return null;
  }

  return toolsCounted(spec.tools);
};

export const formatUsedFor = (integration: Integration): string => {
  const acting = !usesTeamAccount(integration)
    ? t('integrations.integration.receivesEvents')
    : actsAsEachPerson(integration)
      ? t('integrations.integration.actsAsEachPerson')
      : t('integrations.integration.actsAsTeam');
  const tools = formatTools(integration);

  return nonEmpty(tools) ? `${acting} · ${tools}` : acting;
};

const CONNECTION_PROBLEMS: Record<
  NonNullable<Integration['connectionProblem']>,
  string
> = {
  'other-client': t('integrations.integration.connectionProblem.otherClient'),
  'refresh-failed': t(
    'integrations.integration.connectionProblem.refreshFailed',
  ),
  'new-host': t('integrations.integration.connectionProblem.newHost'),
};

export const formatTeamNewHosts = (
  { newHosts }: Integration,
  admin: boolean,
): string | null => {
  if (newHosts.length === 0) {
    return null;
  }

  const hosts = listWithCommaOf(newHosts);

  return admin
    ? t('integrations.integration.newHostsForAdmin', { hosts })
    : t('integrations.integration.newHostsForMember', { hosts });
};

export const formatYourNewHosts = (
  integration: Integration,
  mine: MyConnection | null,
): string | null => {
  const hosts = mine?.newHosts ?? [];

  return hosts.length > 0
    ? t('integrations.integration.yourNewHosts', {
        name: integration.name,
        hosts: listWithCommaOf(hosts),
      })
    : null;
};

export const formatConnectionProblem = ({
  connectionProblem,
}: Integration): string | null =>
  connectionProblem ? CONNECTION_PROBLEMS[connectionProblem] : null;

export const teamAccountPurpose = (integration: Integration): string =>
  actsAsEachPerson(integration)
    ? t('integrations.integration.teamAccountPurposeEvents')
    : t('integrations.integration.teamAccountPurpose');

type Connected = {
  readonly id: string;
  readonly name: string;
  readonly image: string | null;
};

export type Joined = {
  readonly connected: readonly Connected[];
  readonly waiting: readonly MemberResponseDto[];
};

export const joinedOf = (
  integration: string,
  people: readonly PersonConnectionResponseDto[],
  members: readonly MemberResponseDto[],
): Joined => {
  const images = new Map(members.map((member) => [member.id, member.image]));
  const connected = people
    .filter((each) => each.integration === integration)
    .map((each) => ({
      id: each.personId,
      name: each.name || t('integrations.integration.someoneWhoLeft'),
      image: images.get(each.personId) ?? null,
    }));
  const ids = new Set(connected.map((each) => each.id));

  return {
    connected,
    waiting: members.filter((member) => !ids.has(member.id)),
  };
};
