import {
  type ArgumentsHost,
  Catch,
  Inject,
  ServiceUnavailableException,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import {
  BUSY_MESSAGE,
  RETRY_AFTER_SECONDS,
  reportExhaustedConnections,
} from '@platform/http/exhausted-connections';
import { connectionsExhausted } from '@platform/persistence/drizzle/violations';
import { SentryGlobalFilter } from '@sentry/nestjs/setup';
import {
  ERROR_REPORTS,
  type ErrorReportsPort,
} from '@shared-kernel/application/ports/error-reports.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import {
  TELEMETRY,
  type TelemetryPort,
} from '@shared-kernel/application/ports/telemetry.port';

/** Answers what no other filter takes. No free database connection is a reason to try again, not a failure. */
@Catch()
export class UnexpectedErrorFilter extends SentryGlobalFilter {
  constructor(
    private readonly adapterHost: HttpAdapterHost,
    @Inject(LOGGER) private readonly logger: LoggerPort,
    @Inject(ERROR_REPORTS) private readonly reports: ErrorReportsPort,
    @Inject(TELEMETRY) private readonly telemetry: TelemetryPort,
  ) {
    super(adapterHost.httpAdapter);
  }

  override catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http' || !connectionsExhausted(exception)) {
      super.catch(exception, host);
      return;
    }

    reportExhaustedConnections(
      {
        telemetry: this.telemetry,
        reports: this.reports,
        logger: this.logger,
      },
      exception,
      UnexpectedErrorFilter.name,
    );

    const response = host.switchToHttp().getResponse<unknown>();
    const adapter = this.adapterHost.httpAdapter;

    if (adapter.isHeadersSent(response) !== true) {
      adapter.setHeader(response, 'Retry-After', RETRY_AFTER_SECONDS);
    }

    super.catch(new ServiceUnavailableException(BUSY_MESSAGE), host);
  }
}
