import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { BoardChangesDto } from '@work/application/dto/board-changes.dto';
import { TaskMapper } from '@work/application/mappers/task.mapper';
import type { BoardChangesPort } from '@work/application/ports/board-changes.port';
import type { ContentHashPort } from '@work/application/ports/content-hash.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TaskReaderPort } from '@work/application/ports/task-reader.port';
import type { ReadBoardChangesQuery } from '@work/application/queries/read-board-changes.query';
import { blockerTeamsSeen } from '@work/application/services/blocker-teams';
import {
  ListPosition,
  rightsOf,
} from '@work/application/services/list-position';
import { messageReadingOf } from '@work/application/services/message-reading';
import type { WorkAccess } from '@work/application/services/work-access.service';

export class ReadBoardChangesHandler implements QueryHandlerPort<
  ReadBoardChangesQuery,
  BoardChangesDto | null
> {
  constructor(
    private readonly tasks: TaskReaderPort,
    private readonly changes: BoardChangesPort,
    private readonly access: WorkAccess,
    private readonly lines: LineMapsPort,
    private readonly hash: ContentHashPort,
  ) {}

  async execute(query: ReadBoardChangesQuery): Promise<BoardChangesDto | null> {
    try {
      const teamId = TeamId.of(query.teamId);
      const viewer = UserId.of(query.viewerId);
      const held = ListPosition.parse(query.since);

      // The position comes first. A change that lands during the later reads is then sent again, never missed.
      const { sequences, layout, taskIds } = await this.changes.since(
        teamId,
        held?.sequences ?? null,
      );
      const [person, lines] = await Promise.all([
        this.access.viewerOn(teamId, viewer),
        this.lines.ofTeam(teamId),
      ]);

      if (!person.team.seesTasks) {
        return null;
      }

      const position = ListPosition.at(sequences, [
        layout,
        ...rightsOf(person, this.hash),
      ]);
      const changed = held?.drawnAs(position) === true ? taskIds : null;
      const found = await this.tasks.onBoard(teamId, changed);
      const reading = messageReadingOf(person, lines);
      const teamsSeen = await blockerTeamsSeen(
        this.access,
        teamId,
        viewer,
        found,
      );
      const onBoard = new Set(found.map((each) => each.id));

      return {
        whole: changed === null,
        tasks: found.map((each) => ({
          rank: each.rank,
          task: TaskMapper.summaryToDto(each, reading, teamsSeen),
        })),
        removed: (changed ?? [])
          .map((each) => each.value)
          .filter((id) => !onBoard.has(id)),
        position: position.toString(),
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
