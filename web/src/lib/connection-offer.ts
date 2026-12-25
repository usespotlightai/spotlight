import type {
  ConnectionOfferResponseDto,
  ConnectIntegrationRequestDto,
} from '@/lib/api';

export type Agreed = NonNullable<ConnectIntegrationRequestDto['agreed']>;

export const agreedTo = ({
  servers,
  tokenUrl,
}: Pick<ConnectionOfferResponseDto, 'servers' | 'tokenUrl'>): Agreed => ({
  servers: servers.map((each) => each.origin),
  tokenUrl,
});

// What is new comes first. Where the list changed under the eyes of the person, what they had not seen is new too.
export const newFirst = (
  offer: ConnectionOfferResponseDto,
  seen: Agreed | null,
): ConnectionOfferResponseDto => {
  const known = new Set((seen ?? agreedTo(offer)).servers);
  const servers = offer.servers.map((each) => ({
    ...each,
    added: each.added || !known.has(each.origin),
  }));

  return {
    ...offer,
    servers: [
      ...servers.filter((each) => each.added),
      ...servers.filter((each) => !each.added),
    ],
    tokenUrlAdded:
      offer.tokenUrlAdded ||
      (seen !== null && seen.tokenUrl !== offer.tokenUrl),
  };
};

export const formatServerCount = ({
  servers,
}: Pick<ConnectionOfferResponseDto, 'servers'>): string => {
  const added = servers.filter((each) => each.added).length;
  const all = `${servers.length} addresses`;

  return added > 0 ? `${all}, ${added} new` : all;
};

// Plain http stays visible, as it is another server than the same host over https.
export const readableServer = (url: string): string => {
  const { protocol, host, origin } = new URL(url);

  return protocol === 'https:' ? host : origin;
};

export const formatChangedBy = ({
  changedBy,
  changedAt,
}: Pick<ConnectionOfferResponseDto, 'changedBy' | 'changedAt'>):
  | string
  | null => {
  if (changedAt === null) {
    return null;
  }

  const day = new Date(changedAt).toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  return `${changedBy ?? 'Someone who left'}, ${day}`;
};
