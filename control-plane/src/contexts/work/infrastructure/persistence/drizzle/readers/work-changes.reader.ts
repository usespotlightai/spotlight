import { Inject, Injectable } from '@nestjs/common';
import type { ChangeNotice } from '@platform/live/change-notices';
import { personChannel, workspaceChannel } from '@platform/live/live-feed.port';
import {
  LIVE_NOTICE_LOG,
  type LiveNoticeLogPort,
} from '@platform/live/live-notice-log.port';
import {
  CHAT_TOPIC,
  INBOX_TOPIC,
  RUN_TOPIC,
  TASK_TOPIC,
} from '@platform/live/live-topics';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  RUN_PROGRESS,
  type RunProgressPort,
} from '@runs/application/ports/run-progress.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import {
  CONTENT_HASH,
  type ContentHashPort,
} from '@work/application/ports/content-hash.port';
import type {
  ChangesWanted,
  TouchedWork,
  WorkChanges,
  WorkChangesPort,
} from '@work/application/ports/work-changes.port';
import { chat } from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';
import { dispatch } from '@work/infrastructure/persistence/drizzle/schemas/dispatch.schema';
import { task } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import {
  workLine,
  workStation,
} from '@work/infrastructure/persistence/drizzle/schemas/work-station.schema';
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';

const TOLD_BY = [TASK_TOPIC, RUN_TOPIC, CHAT_TOPIC, INBOX_TOPIC];
const CHANGES_AT_MOST = 1_000;

const named = (
  notices: readonly ChangeNotice[],
  id: string,
): readonly string[] => [
  ...new Set(notices.map(({ ids }) => ids[id]).filter(nonEmpty)),
];

const both = (
  some: readonly string[],
  others: readonly (string | null)[],
): readonly string[] => [...new Set([...some, ...others.filter(nonEmpty)])];

@Injectable()
export class DrizzleWorkChanges implements WorkChangesPort {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDatabase,
    @Inject(LIVE_NOTICE_LOG) private readonly log: LiveNoticeLogPort,
    @Inject(CONTENT_HASH) private readonly hash: ContentHashPort,
    @Inject(RUN_PROGRESS) private readonly progress: RunProgressPort,
  ) {}

  async ofTeam(teamId: TeamId, wanted: ChangesWanted): Promise<WorkChanges> {
    const row = firstOf(
      await this.db
        .select({ workspaceId: workStation.workspaceId })
        .from(workStation)
        .where(eq(workStation.teamId, teamId.value))
        .limit(1),
    );

    return row
      ? this.inWorkspace(row.workspaceId, wanted)
      : { sequences: [0], layout: '0', touched: null };
  }

  async inWorkspace(
    workspaceId: string,
    { since, person, queuedToo }: ChangesWanted,
  ): Promise<WorkChanges> {
    const channels = [
      workspaceChannel(workspaceId),
      ...(person ? [personChannel(person.value)] : []),
    ];
    const known = since?.length === channels.length ? since : null;
    const [logs, layout] = await Promise.all([
      Promise.all(
        channels.map((channel, place) =>
          this.log.changes(
            channel,
            known?.[place] ?? null,
            TOLD_BY,
            CHANGES_AT_MOST,
          ),
        ),
      ),
      this.layoutOf(workspaceId),
    ]);

    return {
      sequences: logs.map((each) => each.head),
      layout,
      touched: logs.every((each) => each.complete)
        ? await this.touchedBy(
            workspaceId,
            logs.flatMap((each) => each.notices),
            person,
            queuedToo ? await this.queuedIn(workspaceId, person) : [],
          )
        : null,
    };
  }

  private async layoutOf(workspaceId: string): Promise<string> {
    const lines = await this.db
      .selectDistinct({
        lineId: workStation.lineId,
        version: workLine.lineVersion,
      })
      .from(workStation)
      .leftJoin(workLine, eq(workLine.lineId, workStation.lineId))
      .where(eq(workStation.workspaceId, workspaceId))
      .orderBy(asc(workStation.lineId));

    return this.hash.sha256(JSON.stringify(lines)).slice(0, 16);
  }

  private async queuedIn(
    workspaceId: string,
    person: UserId | null,
  ): Promise<readonly string[]> {
    const [ofTasks, ofChats] = await Promise.all([
      this.db
        .select({ runId: task.currentRunId })
        .from(task)
        .where(
          and(eq(task.workspaceId, workspaceId), isNotNull(task.currentRunId)),
        ),
      person
        ? this.db
            .select({ runId: chat.currentRunId })
            .from(chat)
            .where(
              and(
                eq(chat.workspaceId, workspaceId),
                eq(chat.startedById, person.value),
                isNotNull(chat.currentRunId),
              ),
            )
        : [],
    ]);
    const current = [...ofTasks, ...ofChats]
      .map((each) => each.runId)
      .filter(nonEmpty);
    const found = await this.progress.progressOf(current.map(RunId.of));

    return found
      .filter((each) => each.state === 'queued')
      .map((each) => each.runId.value);
  }

  private async touchedBy(
    workspaceId: string,
    notices: readonly ChangeNotice[],
    person: UserId | null,
    queued: readonly string[],
  ): Promise<TouchedWork> {
    const runIds = both(named(notices, 'runId'), queued);
    const [ofRuns, chatsOfRuns] =
      runIds.length === 0
        ? [[], []]
        : await Promise.all([
            this.db
              .selectDistinct({ taskId: dispatch.taskId })
              .from(dispatch)
              .where(inArray(dispatch.id, [...runIds])),
            person
              ? this.db
                  .select({ id: chat.id })
                  .from(chat)
                  .where(
                    and(
                      eq(chat.workspaceId, workspaceId),
                      eq(chat.startedById, person.value),
                      inArray(chat.currentRunId, [...runIds]),
                    ),
                  )
              : [],
          ]);

    return {
      taskIds: both(
        named(notices, 'taskId'),
        ofRuns.map((row) => row.taskId),
      ),
      runIds,
      chatIds: both(
        named(notices, 'chatId'),
        chatsOfRuns.map((row) => row.id),
      ),
      noticeIds: named(notices, 'noticeId'),
      links: notices.some((notice) => nonEmpty(notice.ids.links)),
    };
  }
}
