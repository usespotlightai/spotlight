import type {
  RunConnectionResponseDto,
  RunNetworkResponseDto,
  TraceConnectionResponseDto,
} from '@/lib/api';
import { sized } from '@/lib/attachment';
import type { Description } from '@/lib/detail';
import { t } from '@/lib/i18n';
import type { TraceNode } from '@/lib/trace';

export type ConnectionOutcome = RunConnectionResponseDto['outcome'];

type ConnectionReason = NonNullable<RunConnectionResponseDto['reason']>;

type ConnectionError = NonNullable<RunConnectionResponseDto['error']>;

export interface ConnectionGroup {
  readonly key: string;
  readonly destination: string;
  readonly outcome: ConnectionOutcome;
  readonly error: ConnectionError | null;
  readonly count: number;
  readonly bytesOut: number;
  readonly bytesIn: number;
}

const destinationOf = (connection: RunConnectionResponseDto): string =>
  connection.port === 443
    ? connection.host
    : `${connection.host}:${connection.port}`;

export const connectionGroups = (
  network: RunNetworkResponseDto,
): ConnectionGroup[] => {
  const groups = new Map<string, ConnectionGroup>();

  for (const connection of network.connections) {
    const destination = destinationOf(connection);
    const key = `${connection.error ?? connection.outcome} ${destination}`;
    const existing = groups.get(key);

    groups.set(key, {
      key,
      destination,
      outcome: connection.outcome,
      error: connection.error,
      count: (existing?.count ?? 0) + 1,
      bytesOut: (existing?.bytesOut ?? 0) + connection.bytesOut,
      bytesIn: (existing?.bytesIn ?? 0) + connection.bytesIn,
    });
  }

  return [...groups.values()].sort(
    (one, other) =>
      Number(other.error !== null) - Number(one.error !== null) ||
      other.bytesIn + other.bytesOut - (one.bytesIn + one.bytesOut) ||
      one.destination.localeCompare(other.destination),
  );
};

export const CONNECTION_OUTCOME_LABELS: Record<ConnectionOutcome, string> = {
  passthrough: t('runs.runNetwork.outcome.passthrough'),
  injected: t('runs.runNetwork.outcome.injected'),
  blocked: t('runs.runNetwork.outcome.blocked'),
  failed: t('runs.runNetwork.outcome.failed'),
};

export const OUTCOME_DESCRIPTION: Record<ConnectionOutcome, string> = {
  passthrough: t('runs.runNetwork.outcomeDescription.passthrough'),
  injected: t('runs.runNetwork.outcomeDescription.injected'),
  blocked: t('runs.runNetwork.outcomeDescription.blocked'),
  failed: t('runs.runNetwork.outcomeDescription.failed'),
};

export const ERROR_LABELS: Record<ConnectionError, string> = {
  blocked: t('runs.runNetwork.outcome.blocked'),
  failed: t('runs.runNetwork.outcome.failed'),
  'auth-failed': t('runs.runNetwork.outcome.authFailed'),
  'server-error': t('runs.runNetwork.outcome.serverError'),
};

const REASON_DESCRIPTION: Record<ConnectionReason, string> = {
  'not-allowed': t('runs.runNetwork.reasonDescription.notAllowed'),
  'private-address': t('runs.runNetwork.reasonDescription.privateAddress'),
  'not-bound': t('runs.runNetwork.reasonDescription.notBound'),
  'no-such-host': t('runs.runNetwork.reasonDescription.noSuchHost'),
  'timed-out': t('runs.runNetwork.reasonDescription.timedOut'),
  'tls-failed': t('runs.runNetwork.reasonDescription.tlsFailed'),
  unreachable: t('runs.runNetwork.reasonDescription.unreachable'),
};

const errorCause = (connection: TraceConnectionResponseDto): string => {
  if (connection.error === 'auth-failed') {
    return t('runs.runNetwork.outcomeDescription.authFailed', {
      status: connection.status ?? '',
    });
  }

  if (connection.error === 'server-error') {
    return t('runs.runNetwork.outcomeDescription.serverError', {
      status: connection.status ?? '',
    });
  }

  return connection.reason
    ? REASON_DESCRIPTION[connection.reason]
    : OUTCOME_DESCRIPTION[connection.outcome];
};

export const describeConnection = (node: TraceNode): Description | null =>
  node.connection
    ? {
        title: t('runs.runNetwork.cause'),
        body: errorCause(node.connection),
        prose: true,
      }
    : null;

export const REASON_LABELS: Record<ConnectionReason, string> = {
  'not-allowed': t('runs.runNetwork.reason.notAllowed'),
  'private-address': t('runs.runNetwork.reason.privateAddress'),
  'not-bound': t('runs.runNetwork.reason.notBound'),
  'no-such-host': t('runs.runNetwork.reason.noSuchHost'),
  'timed-out': t('runs.runNetwork.reason.timedOut'),
  'tls-failed': t('runs.runNetwork.reason.tlsFailed'),
  unreachable: t('runs.runNetwork.reason.unreachable'),
};

export const ENFORCEMENT_LABELS: Record<
  NonNullable<RunNetworkResponseDto['egressEnforcement']>,
  string
> = {
  enforced: t('runs.runNetwork.enforced'),
  'not-enforced': t('runs.runNetwork.notEnforced'),
};

export const ENFORCEMENT_DESCRIPTION: Record<
  NonNullable<RunNetworkResponseDto['egressEnforcement']>,
  string
> = {
  enforced: t('runs.runNetwork.enforcedDescription'),
  'not-enforced': t('runs.runNetwork.notEnforcedDescription'),
};

export const formatTraffic = (group: ConnectionGroup): string =>
  t('runs.runNetwork.traffic', {
    bytesOut: sized(group.bytesOut),
    bytesIn: sized(group.bytesIn),
  });
