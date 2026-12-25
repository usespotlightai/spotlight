import type {
  IntegrationViewResponseDto,
  MemberResponseDto,
  MyConnectionResponseDto,
  PersonConnectionResponseDto,
} from '@/lib/api';
import { toolsCounted } from '@/lib/api-spec';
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
    ? 'Receives events'
    : actsAsEachPerson(integration)
      ? 'Acts as each person'
      : 'Acts as the team';
  const tools = formatTools(integration);

  return nonEmpty(tools) ? `${acting} · ${tools}` : acting;
};

const CONNECTION_PROBLEMS: Record<
  NonNullable<Integration['connectionProblem']>,
  string
> = {
  'other-client': 'Made through another OAuth app',
  'refresh-failed': 'Token refresh failed',
  'new-host': 'Not allowed for every host',
};

const HOSTS = new Intl.ListFormat('en-US', { type: 'conjunction' });

export const formatTeamNewHosts = (
  { newHosts }: Integration,
  admin: boolean,
): string | null =>
  newHosts.length > 0
    ? `The team account is not allowed for ${HOSTS.format(newHosts)} yet. ${admin ? 'Connect it again.' : 'An admin must connect it again.'}`
    : null;

export const formatYourNewHosts = (
  integration: Integration,
  mine: MyConnection | null,
): string | null => {
  const hosts = mine?.newHosts ?? [];

  return hosts.length > 0
    ? `${integration.name} was changed and now also uses ${HOSTS.format(hosts)}. Connect again to allow it. Until then, tools that need this host wait.`
    : null;
};

export const formatConnectionProblem = ({
  connectionProblem,
}: Integration): string | null =>
  connectionProblem ? CONNECTION_PROBLEMS[connectionProblem] : null;

export const teamAccountPurpose = (integration: Integration): string =>
  actsAsEachPerson(integration)
    ? 'Watches and posts for the team.'
    : 'Agents’ tools act as this account.';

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
      name: each.name || 'Someone who left',
      image: images.get(each.personId) ?? null,
    }));
  const ids = new Set(connected.map((each) => each.id));

  return {
    connected,
    waiting: members.filter((member) => !ids.has(member.id)),
  };
};
