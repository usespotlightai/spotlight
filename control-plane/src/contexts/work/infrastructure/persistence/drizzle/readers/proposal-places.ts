import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import type { ProposalView } from '@work/application/ports/proposal-view';
import { stationsPerLine } from '@work/infrastructure/persistence/drizzle/readers/task-trail';
import { task } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { workStation } from '@work/infrastructure/persistence/drizzle/schemas/work-station.schema';
import { inArray } from 'drizzle-orm';

export interface PlacedStation {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly position: number;
  readonly lineId: string;
  readonly lineName: string;
}

export interface ProposedRow {
  readonly lineId: string;
  readonly stationId: string;
  readonly title: string;
  readonly description: string | null;
  readonly state: string;
  readonly taskId: string | null;
  readonly blockedBy: readonly number[];
  readonly blockedByTasks: readonly string[];
  readonly replacedBy: number | null;
  readonly dismissedBecause: string | null;
}

const distinct = (ids: readonly string[]): string[] => [...new Set(ids)];

export class ProposalPlaces {
  private constructor(
    private readonly stations: readonly PlacedStation[],
    private readonly counts: ReadonlyMap<string, number>,
    private readonly titles: ReadonlyMap<string, string>,
  ) {}

  static async of(
    db: DrizzleDatabase,
    named: {
      readonly stationIds: readonly string[];
      readonly blockerIds: readonly string[];
    },
  ): Promise<ProposalPlaces> {
    const stationIds = distinct(named.stationIds);
    const blockerIds = distinct(named.blockerIds);
    const [stations, blockers] = await Promise.all([
      stationIds.length > 0
        ? db
            .select({
              id: workStation.stationId,
              name: workStation.name,
              color: workStation.color,
              position: workStation.position,
              lineId: workStation.lineId,
              lineName: workStation.lineName,
            })
            .from(workStation)
            .where(inArray(workStation.stationId, stationIds))
        : [],
      blockerIds.length > 0
        ? db
            .select({ id: task.id, title: task.title })
            .from(task)
            .where(inArray(task.id, blockerIds))
        : [],
    ]);

    return new ProposalPlaces(
      stations,
      await stationsPerLine(
        db,
        stations.map((each) => each.lineId),
      ),
      new Map(blockers.map((each) => [each.id, each.title] as const)),
    );
  }

  station(stationId: string): PlacedStation | undefined {
    return this.stations.find((each) => each.id === stationId);
  }

  stationCount(lineId: string): number {
    return this.counts.get(lineId) ?? 1;
  }

  view(
    proposed: ProposedRow,
    stillBlocks: (position: number) => boolean,
  ): ProposalView {
    const placed = this.station(proposed.stationId);

    return {
      lineId: proposed.lineId,
      lineName: placed?.lineName ?? null,
      stationId: proposed.stationId,
      stationName: placed?.name ?? null,
      stationColor: placed?.color ?? null,
      stationPosition: placed?.position ?? null,
      stationCount: placed ? this.stationCount(placed.lineId) : null,
      title: proposed.title,
      description: proposed.description,
      state: proposed.state,
      taskId: proposed.taskId,
      blockedBy: proposed.blockedBy.filter(stillBlocks),
      blockedByTasks: proposed.blockedByTasks.flatMap((taskId) => {
        const title = this.titles.get(taskId);

        return title === undefined ? [] : [{ taskId, title }];
      }),
      replacedBy: proposed.replacedBy,
      dismissedBecause: proposed.dismissedBecause,
    };
  }
}
