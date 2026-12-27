import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';

export const BUSY_MESSAGE = 'The service is busy. Please retry shortly.';

export const RETRY_AFTER_SECONDS = '5';

const CONNECTIONS_REFUSED_METRIC = 'spotlight_db_connection_refused_total';

class DatabaseConnectionsExhausted extends Error {
  constructor(readonly cause: unknown) {
    super('The database refused a connection');
  }
}

export const reportExhaustedConnections = (
  to: {
    readonly telemetry: TelemetryPort;
    readonly reports: ErrorReportsPort;
    readonly logger: LoggerPort;
  },
  exception: unknown,
  context: string,
): void => {
  to.telemetry.count(CONNECTIONS_REFUSED_METRIC);
  to.reports.report(new DatabaseConnectionsExhausted(exception), {
    source: 'db.pool_exhausted',
  });
  to.logger.error({ err: exception, context }, 'Refused a database connection');
};
