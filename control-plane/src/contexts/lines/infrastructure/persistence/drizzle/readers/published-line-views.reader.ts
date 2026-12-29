import type { LineView } from '@lines/application/contracts/line-view.contract';
import type { StoredLine } from '@lines/application/contracts/stored-line.contract';
import { LinesKeepChangingError } from '@lines/application/errors/lines-keep-changing.error';
import { LineViewMapper } from '@lines/application/mappers/line-view.mapper';
import {
  type ContentHashPort,
  LINES_CONTENT_HASH,
} from '@lines/application/ports/content-hash.port';
import type { PublishedLineViewsPort } from '@lines/application/ports/published-line-views.port';
import {
  hydratedLines,
  type LineRow,
  linesToAssemble,
} from '@lines/infrastructure/persistence/drizzle/line-hydration';
import {
  line,
  station,
} from '@lines/infrastructure/persistence/drizzle/schemas/line.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import {
  ERROR_REPORTS,
  type ErrorReportsPort,
} from '@shared-kernel/application/ports/error-reports.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import { OncePer } from '@shared-kernel/application/services/once-per';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq, gt, inArray, type SQL } from 'drizzle-orm';

const TOLD_EVERY_MS = 60 * 60_000;

@Injectable()
export class DrizzlePublishedLineViews implements PublishedLineViewsPort {
  readonly #told = new OncePer(TOLD_EVERY_MS);

  constructor(
    private readonly context: DrizzleContext,
    @Inject(LINES_CONTENT_HASH) private readonly hash: ContentHashPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
    @Inject(LOGGER) private readonly logger: LoggerPort,
    @Inject(ERROR_REPORTS) private readonly reports: ErrorReportsPort,
  ) {}

  async withId(lineId: LineId): Promise<LineView | null> {
    const found = firstOf(await this.viewsWhere(eq(line.id, lineId.value)));

    return found ?? null;
  }

  async atStation(stationId: StationId): Promise<LineView | null> {
    const found = firstOf(
      await this.viewsWhere(
        inArray(
          line.id,
          this.context.db
            .select({ lineId: station.lineId })
            .from(station)
            .where(eq(station.id, stationId.value)),
        ),
      ),
    );

    return found ?? null;
  }

  ofTeam(teamId: TeamId): Promise<readonly LineView[]> {
    return this.viewsWhere(eq(line.teamId, teamId.value));
  }

  ofWorkspace(workspaceId: WorkspaceId): Promise<readonly LineView[]> {
    return this.viewsWhere(eq(line.workspaceId, workspaceId.value));
  }

  keepingWarmSandboxes(): Promise<readonly LineView[]> {
    return this.readableWhere(gt(line.warmSandboxes, 0));
  }

  all(): Promise<readonly LineView[]> {
    return this.readableWhere(undefined);
  }

  async stored(lineIds: readonly LineId[]): Promise<readonly StoredLine[]> {
    if (lineIds.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select({ id: line.id, warmSandboxes: line.warmSandboxes })
      .from(line)
      .where(
        inArray(
          line.id,
          lineIds.map((each) => each.value),
        ),
      );

    return rows.map(({ id, warmSandboxes }) => ({
      id: LineId.of(id),
      warmSandboxes,
    }));
  }

  // A line that cannot be read back is told and left out.
  private async readableWhere(
    where: SQL | undefined,
  ): Promise<readonly LineView[]> {
    const { rows, changing, lineOf } = await linesToAssemble(
      this.context,
      (among) => this.rowsWhere(and(where, among)),
    );

    for (const row of changing) {
      this.tell(row, new LinesKeepChangingError([row.id]));
    }

    return rows.flatMap((row) => {
      try {
        return [LineViewMapper.of(lineOf(row), this.hash)];
      } catch (error) {
        this.tell(row, error);
        return [];
      }
    });
  }

  private tell({ id, workspaceId, teamId }: LineRow, error: unknown): void {
    if (!this.#told.due(id, this.clock.now())) {
      return;
    }

    this.logger.error(
      { err: error, lineId: id, workspaceId, teamId },
      'A stored line cannot be read; background jobs go on without it',
    );
    this.reports.report(error, { source: 'Stored lines', workspaceId, teamId });
  }

  private async viewsWhere(
    where: SQL | undefined,
  ): Promise<readonly LineView[]> {
    const lines = await hydratedLines(this.context, (among) =>
      this.rowsWhere(and(where, among)),
    );

    return lines.map((each) => LineViewMapper.of(each, this.hash));
  }

  private rowsWhere(where: SQL | undefined): Promise<LineRow[]> {
    return this.context.db
      .select()
      .from(line)
      .where(where)
      .orderBy(line.createdAt, line.id);
  }
}
