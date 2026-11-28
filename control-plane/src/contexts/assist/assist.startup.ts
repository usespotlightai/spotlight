import { AssistSessions } from '@assist/application/services/assist-sessions.service';
import type { OnApplicationBootstrap, Provider } from '@nestjs/common';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';

export const RETIRED_ASSIST_PURPOSES: readonly string[] = [
  'insights.judge',
  'insights.pair-judge',
  'insights.claims',
];

class AssistStartup implements OnApplicationBootstrap {
  constructor(
    private readonly sessions: AssistSessions,
    private readonly logger: LoggerPort,
  ) {}

  onApplicationBootstrap(): void {
    void this.sessions
      .retire(RETIRED_ASSIST_PURPOSES)
      .then((failures) => {
        for (const failure of failures) {
          this.logger.error(
            { err: failure.error, runId: failure.run.value },
            'retiring an assist session',
          );
        }
      })
      .catch((error: unknown) => {
        this.logger.error({ err: error }, 'retiring assist sessions');
      });
  }
}

export const ASSIST_STARTUP: Provider = {
  provide: AssistStartup,
  inject: [AssistSessions, LOGGER],
  useFactory: (sessions: AssistSessions, logger: LoggerPort) =>
    new AssistStartup(sessions, logger),
};
