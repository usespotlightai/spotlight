import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  newerThan,
  pageOf,
  sortableTime,
} from '@platform/persistence/drizzle/keyset';
import { timeCursorOf } from '@platform/persistence/drizzle/page-cursor';
import type {
  EndedPlatformRunner,
  EndedPlatformRunnersPort,
  EndedPlatformRunnersRequest,
} from '@runners/application/ports/ended-platform-runners.port';
import { runner } from '@runners/infrastructure/persistence/drizzle/schemas/runner.schema';
import type { Page } from '@shared-kernel/application/dto/page.dto';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { and, asc, eq, gte, lt } from 'drizzle-orm';

@Injectable()
export class DrizzleEndedPlatformRunners implements EndedPlatformRunnersPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async list(
    request: EndedPlatformRunnersRequest,
  ): Promise<Page<EndedPlatformRunner>> {
    const cursor = timeCursorOf(request.after);
    const rows = await this.db
      .select({
        runnerId: runner.id,
        workspaceId: runner.workspaceId,
        startedAt: runner.startedAt,
        claimedAt: runner.claimedAt,
        endedAt: runner.endedAt,
        endedKey: sortableTime(runner.endedAt),
      })
      .from(runner)
      .where(
        and(
          eq(runner.platform, true),
          gte(runner.endedAt, request.since),
          lt(runner.endedAt, request.until),
          cursor ? newerThan(runner.endedAt, runner.id, cursor) : undefined,
        ),
      )
      .orderBy(asc(runner.endedAt), asc(runner.id))
      .limit(request.limit + 1);
    const page = pageOf(rows, request.limit, (row) => ({
      key: row.endedKey,
      id: row.runnerId,
    }));

    return {
      items: page.items.map(({ endedKey: _, endedAt, ...each }) => {
        if (endedAt === null) {
          throw new InconsistentStateError(
            'runner',
            `with id ${each.runnerId} is listed without an end`,
          );
        }

        return { ...each, endedAt };
      }),
      next: page.next,
    };
  }
}
