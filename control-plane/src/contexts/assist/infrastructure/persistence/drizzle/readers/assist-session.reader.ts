import type {
  AssistSessionReaderPort,
  NamedSessionRow,
} from '@assist/application/ports/assist-session-reader.port';
import type { OpenAssistSessions } from '@assist/application/ports/assist-session-waits.port';
import { assistSession } from '@assist/infrastructure/persistence/drizzle/schemas/assist-session.schema';
import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { and, eq, inArray } from 'drizzle-orm';

@Injectable()
export class DrizzleAssistSessionReader implements AssistSessionReaderPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async sessionsOf(
    ids: readonly string[],
  ): Promise<readonly NamedSessionRow[]> {
    if (ids.length === 0) {
      return [];
    }

    return this.db
      .select({
        id: assistSession.id,
        purpose: assistSession.purpose,
        key: assistSession.key,
        basedOnRun: assistSession.basedOnRunId,
      })
      .from(assistSession)
      .where(inArray(assistSession.id, [...ids]));
  }

  async openRunsOf(sessions: OpenAssistSessions): Promise<readonly string[]> {
    if (sessions.basedOnRuns.length === 0) {
      return [];
    }

    const rows = await this.db
      .select({ run: assistSession.runId })
      .from(assistSession)
      .where(
        and(
          eq(assistSession.workspaceId, sessions.workspaceId),
          eq(assistSession.purpose, sessions.purpose),
          inArray(assistSession.status, ['ordered', 'running']),
          inArray(assistSession.basedOnRunId, [...sessions.basedOnRuns]),
        ),
      );

    return rows.map((each) => each.run);
  }
}
