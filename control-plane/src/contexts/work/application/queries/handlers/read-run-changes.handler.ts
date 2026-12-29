import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ListChangesDto } from '@work/application/dto/list-changes.dto';
import { FIRST_PAGE } from '@work/application/dto/page.dto';
import type { TeamRunDto } from '@work/application/dto/task-run.dto';
import { TaskRunMapper } from '@work/application/mappers/task-run.mapper';
import type { ContentHashPort } from '@work/application/ports/content-hash.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { RunReaderPort } from '@work/application/ports/run-reader.port';
import type { WorkChangesPort } from '@work/application/ports/work-changes.port';
import type { ReadRunChangesQuery } from '@work/application/queries/read-run-changes.query';
import {
  ListPosition,
  rightsOf,
} from '@work/application/services/list-position';
import { messageReadingOn } from '@work/application/services/message-reading';
import type { RunAccess } from '@work/application/services/run-access.service';

const RUNS_AT_MOST = 200;

export class ReadRunChangesHandler implements QueryHandlerPort<
  ReadRunChangesQuery,
  ListChangesDto<TeamRunDto> | null
> {
  constructor(
    private readonly runs: RunReaderPort,
    private readonly changes: WorkChangesPort,
    private readonly access: RunAccess,
    private readonly lines: LineMapsPort,
    private readonly hash: ContentHashPort,
  ) {}

  async execute(
    query: ReadRunChangesQuery,
  ): Promise<ListChangesDto<TeamRunDto> | null> {
    try {
      const teamId = TeamId.of(query.teamId);
      const person = UserId.of(query.viewerId);

      if (!(await this.access.seesTeamRuns(teamId, person))) {
        return null;
      }

      const held = ListPosition.parse(query.since);
      const { sequences, layout, touched } = await this.changes.ofTeam(teamId, {
        since: held?.sequences ?? null,
        person: null,
        queuedToo: true,
      });
      const reading = await messageReadingOn(
        this.access.viewerOn(teamId, person),
        this.lines,
        teamId,
      );
      const position = ListPosition.at(sequences, [
        layout,
        ...rightsOf(reading.viewer, this.hash),
      ]);
      const changed =
        held?.drawnAs(position) === true && touched?.links === false
          ? touched
          : null;
      const updated = changed
        ? await this.runs.listForTeamTasks(
            teamId,
            changed.taskIds.map(TaskId.of),
            RUNS_AT_MOST,
          )
        : null;
      const found = updated
        ? { items: updated, next: null }
        : await this.runs.listForTeam(teamId, FIRST_PAGE, null);
      const listed = new Set(found.items.map((each) => each.id));

      return {
        whole: updated === null,
        items: found.items.map((each) =>
          TaskRunMapper.teamSummaryToDto(each, reading),
        ),
        removed:
          updated && changed
            ? changed.runIds.filter((id) => !listed.has(id))
            : [],
        next: found.next,
        position: position.toString(),
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
