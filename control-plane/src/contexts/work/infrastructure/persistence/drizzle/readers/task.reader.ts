import {
  PERSON_READER,
  type PersonReaderPort,
} from '@identity/application/ports/person-reader.port';
import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { after, pageOf } from '@platform/persistence/drizzle/keyset';
import { cursorOf } from '@platform/persistence/drizzle/page-cursor';
import { holdsEachWord } from '@platform/persistence/drizzle/word-search';
import {
  RUN_PROGRESS,
  type RunProgressPort,
} from '@runs/application/ports/run-progress.port';
import type { Page } from '@shared-kernel/application/dto/page.dto';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type {
  BoardTaskSummary,
  LinkedTaskSummary,
  TaskListing,
  TaskNoteSummary,
  TaskReaderPort,
  TaskSummary,
  TaskHoldSummary,
} from '@work/application/ports/task-reader.port';
import type { RanOn } from '@work/domain/services/config-drift';
import { moveDue } from '@work/domain/services/deferred-moves';
import { TaskOrigin } from '@work/domain/value-objects/task-origin.vo';
import { toDeferredMove } from '@work/infrastructure/persistence/drizzle/mappers/deferred-move.mapper';
import { progressOfCurrentRuns } from '@work/infrastructure/persistence/drizzle/readers/current-progress';
import {
  attachmentsFor,
  attachmentsOf,
  awaitedReviewsFor,
  stationsPerLine,
  tasksWithUnsettledPullRequests,
} from '@work/infrastructure/persistence/drizzle/readers/task-trail';
import { dispatch } from '@work/infrastructure/persistence/drizzle/schemas/dispatch.schema';
import {
  task,
  taskNote,
  taskPullRequest,
  taskHold,
} from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { workStation } from '@work/infrastructure/persistence/drizzle/schemas/work-station.schema';
import {
  and,
  arrayOverlaps,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';

interface LinkingRow {
  readonly id: string;
  readonly blockedBy: readonly string[];
  readonly completedBlockers: readonly string[];
}

type Links = Pick<TaskSummary, 'blockedBy' | 'blocks' | 'related'>;

type LinksOf = (row: LinkingRow) => Links;

interface LastRanOn {
  readonly stationId: string | null;
  readonly ranOn: RanOn | null;
}

const ranOnHere = (
  last: LastRanOn | undefined,
  stationId: string,
): RanOn | null => (last?.stationId === stationId ? last.ranOn : null);

const ON_BOARD = and(
  ne(workStation.kind, 'completed'),
  eq(task.isSetup, false),
);

const NO_LINKS: Links = { blockedBy: [], blocks: [], related: [] };

interface OpenHoldRow {
  readonly heldBy: string;
  readonly startedAt: Date;
  readonly turnRunIds: readonly string[];
  readonly heldMoveTo: string | null;
  readonly heldMoveWhy: string | null;
  readonly heldMoveHappening: string | null;
  readonly chatId: string | null;
}

type HoldPerson = TaskHoldSummary['by'];

const searchedFor = (search: SearchWords | null): SQL | undefined =>
  holdsEachWord(search, [task.title, task.description]);

// The move that the line still makes when it resumes.
const heldMoveOf = (
  row: OpenHoldRow,
  hasUnsettledPullRequest: boolean,
): string | null =>
  nonEmpty(row.heldMoveTo)
    ? (moveDue(
        toDeferredMove({
          to: row.heldMoveTo,
          why: row.heldMoveWhy,
          happening: row.heldMoveHappening,
        }),
        hasUnsettledPullRequest,
      )?.to.value ?? null)
    : null;

const holdOf = (
  row: OpenHoldRow | null,
  person: (id: string) => HoldPerson,
  hasUnsettledPullRequest: boolean,
): TaskHoldSummary | null =>
  row
    ? {
        by: person(row.heldBy),
        startedAt: row.startedAt,
        runId: row.turnRunIds[row.turnRunIds.length - 1] ?? null,
        heldMoveTo: heldMoveOf(row, hasUnsettledPullRequest),
        chatId: row.chatId,
      }
    : null;

@Injectable()
export class DrizzleTaskReader implements TaskReaderPort {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDatabase,
    @Inject(PERSON_READER) private readonly people: PersonReaderPort,
    @Inject(RUN_PROGRESS) private readonly progress: RunProgressPort,
  ) {}

  async listForTeam(
    teamId: TeamId,
    listing: TaskListing,
  ): Promise<Page<TaskSummary>> {
    const searched = searchedFor(listing.search);

    if (listing.state === 'board') {
      return {
        items: await this.summariesIn(teamId, and(ON_BOARD, searched), null),
        next: null,
      };
    }

    const { page } = listing;
    const before = cursorOf(page.before);
    const rows = await this.summariesIn(
      teamId,
      and(
        eq(workStation.kind, 'completed'),
        eq(task.isSetup, false),
        nonEmpty(listing.lineId)
          ? eq(workStation.lineId, listing.lineId)
          : undefined,
        searched,
        before ? after(task.rank, task.id, before) : undefined,
      ),
      page.limit + 1,
    );

    return pageOf(rows, page.limit, (row) => ({ key: row.rank, id: row.id }));
  }

  async findInTeam(
    teamId: TeamId,
    taskId: TaskId,
  ): Promise<TaskSummary | null> {
    const found = firstOf(
      await this.summariesIn(teamId, eq(task.id, taskId.value), 1),
    );

    return found ?? null;
  }

  async onBoard(
    teamId: TeamId,
    only: readonly TaskId[] | null,
  ): Promise<readonly BoardTaskSummary[]> {
    if (only?.length === 0) {
      return [];
    }

    return this.summariesIn(
      teamId,
      and(
        ON_BOARD,
        only === null
          ? undefined
          : inArray(
              task.id,
              only.map((each) => each.value),
            ),
      ),
      null,
    );
  }

  private async summariesIn(
    teamId: TeamId,
    narrowedTo: SQL | undefined,
    limit: number | null,
  ): Promise<BoardTaskSummary[]> {
    const listed = this.db
      .select({
        id: task.id,
        rank: task.rank,
        stationId: task.stationId,
        revision: task.revision,
        title: task.title,
        description: task.description,
        createdAt: task.createdAt,
        currentRunId: task.currentRunId,
        finishedAt: task.finishedAt,
        reviewedPullRequest: task.reviewedPullRequest,
        createdById: task.createdById,
        assigneeId: task.assigneeId,
        openedFrom: task.openedFrom,
        originStationId: task.originStationId,
        notStartedStationId: task.notStartedStationId,
        notStartedHarness: task.notStartedHarness,
        sessionId: task.sessionId,
        blockedBy: task.blockedBy,
        completedBlockers: task.completedBlockers,
        hold: {
          heldBy: taskHold.heldBy,
          startedAt: taskHold.startedAt,
          turnRunIds: taskHold.turnRunIds,
          heldMoveTo: taskHold.heldMoveTo,
          heldMoveWhy: taskHold.heldMoveWhy,
          heldMoveHappening: taskHold.heldMoveHappening,
          chatId: taskHold.chatId,
        },
      })
      .from(task)
      .innerJoin(workStation, eq(workStation.stationId, task.stationId))
      .leftJoin(
        taskHold,
        and(eq(taskHold.taskId, task.id), isNull(taskHold.endedAt)),
      )
      .where(and(eq(workStation.teamId, teamId.value), narrowedTo))
      .orderBy(asc(task.rank), asc(task.id))
      .$dynamic();
    const rows = await (limit === null ? listed : listed.limit(limit));

    const [
      notes,
      pulled,
      awaited,
      attached,
      people,
      progressOf,
      links,
      lastRanOn,
      withUnsettledPullRequest,
    ] = await Promise.all([
      this.latestNotes(rows.map((row) => row.id)),
      this.ownedPullRequests(rows.map((row) => row.id)),
      awaitedReviewsFor(
        this.db,
        rows.map((row) => row.id),
      ),
      attachmentsFor(
        this.db,
        rows.map((row) => row.id),
      ),
      this.people.findMany(
        [
          ...rows.flatMap((row) => [row.createdById, row.assigneeId]),
          ...rows.map((row) => row.hold?.heldBy),
        ].flatMap((id) => (nonEmpty(id) ? [UserId.of(id)] : [])),
      ),
      progressOfCurrentRuns(
        this.progress,
        rows.map((row) => row.currentRunId),
        true,
      ),
      this.links(rows),
      this.lastRanOn(
        rows.flatMap((row) =>
          nonEmpty(row.currentRunId) || nonEmpty(row.sessionId) ? [row.id] : [],
        ),
      ),
      tasksWithUnsettledPullRequests(
        this.db,
        rows.flatMap((row) => (nonEmpty(row.hold?.heldMoveTo) ? [row.id] : [])),
      ),
    ]);
    const person = (id: string) => ({
      id,
      name: people.get(id)?.name ?? '',
      image: people.get(id)?.image ?? null,
    });

    return rows.map(
      ({
        currentRunId,
        finishedAt,
        createdById,
        assigneeId,
        reviewedPullRequest,
        openedFrom,
        hold,
        notStartedStationId,
        notStartedHarness,
        sessionId,
        blockedBy,
        completedBlockers,
        ...rest
      }) => ({
        ...rest,
        pullRequests: nonEmpty(reviewedPullRequest)
          ? [reviewedPullRequest]
          : (pulled.get(rest.id) ?? []),
        attachments: attachmentsOf(attached, rest.id).own,
        progress: awaited.has(rest.id) ? null : progressOf(currentRunId),
        awaitingReview: awaited.get(rest.id) ?? null,
        finished: finishedAt !== null,
        running: currentRunId !== null,
        createdBy: nonEmpty(createdById) ? person(createdById) : null,
        assignee: nonEmpty(assigneeId) ? person(assigneeId) : null,
        note: notes.get(rest.id) ?? null,
        source: TaskOrigin.decode(openedFrom).integration?.value ?? null,
        origin: TaskOrigin.decode(openedFrom).kind,
        hold: holdOf(hold, person, withUnsettledPullRequest.has(rest.id)),
        runNotStarted:
          nonEmpty(notStartedHarness) &&
          notStartedStationId === rest.stationId &&
          currentRunId === null &&
          finishedAt === null
            ? { harness: notStartedHarness }
            : null,
        keepsSession: nonEmpty(sessionId),
        ranOn: ranOnHere(lastRanOn.get(rest.id), rest.stationId),
        blocked: blockedBy.length > 0,
        ...links({ id: rest.id, blockedBy, completedBlockers }),
      }),
    );
  }

  // The configuration the task's latest run was ordered with, for the run a person's answer would continue.
  private async lastRanOn(
    taskIds: readonly string[],
  ): Promise<ReadonlyMap<string, LastRanOn>> {
    if (taskIds.length === 0) {
      return new Map();
    }

    // Read only the parts that drift compares, not the full configuration. The order agrees with dispatch_task_idx, so Postgres can read that index backwards.
    const rows = await this.db
      .selectDistinctOn([dispatch.taskId], {
        taskId: dispatch.taskId,
        stationId: dispatch.stationId,
        configured: sql<boolean>`${dispatch.stationConfig} is not null`,
        image: sql<string | null>`${dispatch.stationConfig}->>'image'`,
        prompt: sql<string | null>`${dispatch.stationConfig}->>'prompt'`,
        repositories: sql<
          RanOn['repositories'] | null
        >`${dispatch.stationConfig}->'repositories'`,
      })
      .from(dispatch)
      .where(
        and(inArray(dispatch.taskId, [...taskIds]), eq(dispatch.kind, 'task')),
      )
      .orderBy(desc(dispatch.taskId), desc(dispatch.orderedAt));

    return new Map(
      rows.flatMap((row) =>
        nonEmpty(row.taskId)
          ? [
              [
                row.taskId,
                {
                  stationId: row.stationId,
                  ranOn: row.configured
                    ? {
                        image: row.image,
                        prompt: row.prompt,
                        repositories: row.repositories ?? [],
                      }
                    : null,
                },
              ],
            ]
          : [],
      ),
    );
  }

  private async links(rows: readonly LinkingRow[]): Promise<LinksOf> {
    const ids = rows.map((row) => row.id);

    if (ids.length === 0) {
      return () => NO_LINKS;
    }

    const named = [
      ...new Set(
        rows.flatMap((row) => [...row.blockedBy, ...row.completedBlockers]),
      ),
    ];
    const linkedRow = {
      id: task.id,
      title: task.title,
      teamId: workStation.teamId,
      lineId: workStation.lineId,
      color: workStation.color,
      position: workStation.position,
      blockedBy: task.blockedBy,
      completedBlockers: task.completedBlockers,
    };
    const [blockers, waiting] = await Promise.all([
      named.length === 0
        ? []
        : this.db
            .select(linkedRow)
            .from(task)
            .innerJoin(workStation, eq(workStation.stationId, task.stationId))
            .where(inArray(task.id, named)),
      this.db
        .select(linkedRow)
        .from(task)
        .innerJoin(workStation, eq(workStation.stationId, task.stationId))
        .where(
          or(
            arrayOverlaps(task.blockedBy, ids),
            arrayOverlaps(task.completedBlockers, ids),
          ),
        )
        .orderBy(asc(task.rank), asc(task.id)),
    ]);
    const counts = await stationsPerLine(
      this.db,
      [...blockers, ...waiting].map((each) => each.lineId),
    );
    const summary = (each: (typeof waiting)[number]): LinkedTaskSummary => ({
      id: each.id,
      title: each.title,
      teamId: each.teamId,
      station: {
        color: each.color,
        position: each.position,
        count: counts.get(each.lineId) ?? 1,
      },
    });
    const byId = new Map(blockers.map((each) => [each.id, summary(each)]));
    const summariesOf = (taskIds: readonly string[]) =>
      taskIds.flatMap((id) => {
        const found = byId.get(id);

        return found ? [found] : [];
      });

    return (row) => ({
      blockedBy: summariesOf(row.blockedBy),
      blocks: waiting
        .filter((each) => each.blockedBy.includes(row.id))
        .map(summary),
      related: [
        ...summariesOf(row.completedBlockers),
        ...waiting
          .filter((each) => each.completedBlockers.includes(row.id))
          .map(summary),
      ],
    });
  }

  private async ownedPullRequests(
    taskIds: string[],
  ): Promise<Map<string, string[]>> {
    if (taskIds.length === 0) {
      return new Map();
    }

    const rows = await this.db
      .select({ taskId: taskPullRequest.taskId, url: taskPullRequest.url })
      .from(taskPullRequest)
      .where(inArray(taskPullRequest.taskId, taskIds))
      .orderBy(asc(taskPullRequest.openedAt), asc(taskPullRequest.url));
    const owned = new Map<string, string[]>();

    for (const row of rows) {
      owned.set(row.taskId, [...(owned.get(row.taskId) ?? []), row.url]);
    }

    return owned;
  }

  private async latestNotes(
    taskIds: string[],
  ): Promise<Map<string, TaskNoteSummary>> {
    if (taskIds.length === 0) {
      return new Map();
    }

    const rows = await this.db
      .selectDistinctOn([taskNote.taskId], {
        taskId: taskNote.taskId,
        position: taskNote.position,
        station: taskNote.station,
        body: taskNote.body,
      })
      .from(taskNote)
      .where(inArray(taskNote.taskId, taskIds))
      .orderBy(taskNote.taskId, desc(taskNote.position));

    return new Map(rows.map(({ taskId, ...note }) => [taskId, note] as const));
  }
}
