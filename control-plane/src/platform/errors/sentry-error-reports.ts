import { Injectable } from '@nestjs/common';
import { captureException } from '@sentry/nestjs';
import type {
  ErrorAbout,
  ErrorReportsPort,
} from '@shared-kernel/application/ports/error-reports.port';

@Injectable()
export class SentryErrorReports implements ErrorReportsPort {
  report(error: unknown, about: ErrorAbout): void {
    const tags = Object.fromEntries(
      Object.entries({
        source: about.source,
        workspace: about.workspaceId,
        team: about.teamId,
        task: about.taskId,
        run: about.runId,
        reviewWork: about.reviewWorkId,
      }).filter(([, value]) => value !== undefined),
    );

    try {
      captureException(error, { tags });
    } catch {
      // Sentry cannot read it, such as a revoked proxy, but that it happened still counts.
      captureException(new Error('An error that cannot be read'), { tags });
    }
  }
}
