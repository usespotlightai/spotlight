import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type {
  DismissedProposalReaderPort,
  DismissedProposalReading,
} from '@work/application/ports/dismissed-proposal-reader.port';
import {
  chat,
  chatMessage,
} from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';
import { taskProposal } from '@work/infrastructure/persistence/drizzle/schemas/task-proposal.schema';
import { workStation } from '@work/infrastructure/persistence/drizzle/schemas/work-station.schema';
import { and, desc, eq, lt, ne, sql } from 'drizzle-orm';

const decidedInChat = sql<Date>`(${chatMessage.proposal}->>'decidedAt')::timestamptz`;

@Injectable()
export class DrizzleDismissedProposalReader implements DismissedProposalReaderPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async ofTeam(
    teamId: TeamId,
    before: Date | null,
    limit: number,
  ): Promise<readonly DismissedProposalReading[]> {
    const [inChats, onTasks] = await Promise.all([
      this.inChats(teamId, before, limit),
      this.onTasks(teamId, before, limit),
    ]);

    return [...inChats, ...onTasks]
      .sort((one, other) => +other.dismissedAt - +one.dismissedAt)
      .slice(0, limit);
  }

  private inChats(
    teamId: TeamId,
    before: Date | null,
    limit: number,
  ): Promise<DismissedProposalReading[]> {
    return this.db
      .select({
        title: sql<string>`${chatMessage.proposal}->>'title'`,
        description: sql<
          string | null
        >`${chatMessage.proposal}->>'description'`,
        dismissedAt: decidedInChat.mapWith(taskProposal.decidedAt),
        because: sql<
          string | null
        >`${chatMessage.proposal}->>'dismissedBecause'`,
      })
      .from(chatMessage)
      .innerJoin(chat, eq(chat.id, chatMessage.chatId))
      .where(
        and(
          eq(chat.teamId, teamId.value),
          ne(chat.scope, 'private'),
          eq(chatMessage.kind, 'proposed'),
          before ? lt(chatMessage.at, before) : undefined,
          sql`${chatMessage.proposal}->>'state' = 'dismissed'`,
        ),
      )
      .orderBy(desc(decidedInChat))
      .limit(limit);
  }

  private async onTasks(
    teamId: TeamId,
    before: Date | null,
    limit: number,
  ): Promise<DismissedProposalReading[]> {
    const rows = await this.db
      .select({
        title: taskProposal.title,
        description: taskProposal.description,
        dismissedAt: taskProposal.decidedAt,
        because: taskProposal.dismissedBecause,
      })
      .from(taskProposal)
      .innerJoin(workStation, eq(workStation.stationId, taskProposal.stationId))
      .where(
        and(
          eq(workStation.teamId, teamId.value),
          eq(taskProposal.state, 'dismissed'),
          before ? lt(taskProposal.proposedAt, before) : undefined,
        ),
      )
      .orderBy(desc(taskProposal.decidedAt))
      .limit(limit);

    return rows.flatMap(({ dismissedAt, ...row }) =>
      dismissedAt ? [{ ...row, dismissedAt }] : [],
    );
  }
}
