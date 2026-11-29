import type { BuiltInToolUse } from '@work/application/ports/built-in-tool-uses.port';
import type {
  ChatToolContext,
  TaskToolContext,
  ToolContext,
} from '@work/application/ports/integration-tools.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type {
  OpenTaskReaderPort,
  OpenTaskReading,
} from '@work/application/ports/open-task-reader.port';
import { excerptOf } from '@work/application/rendering/excerpt';
import { UnknownStationError } from '@work/domain/exceptions/unknown-station.error';
import { OPEN_TASKS } from '@work/domain/value-objects/built-in-tools';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';

const MAX_TASKS = 50;

const EXCERPT_LENGTH = 600;

interface Listed {
  readonly line: LineMap;
  readonly task: OpenTaskReading;
}

export class OpenTasksToolUse implements BuiltInToolUse {
  readonly tool = OPEN_TASKS;

  constructor(
    private readonly lines: LineMapsPort,
    private readonly tasks: OpenTaskReaderPort,
  ) {}

  async call(context: ToolContext): Promise<unknown> {
    const listed =
      context.kind === 'task'
        ? await this.onLineOf(context)
        : await this.ofTeam(context);
    const tasks = listed.slice(0, MAX_TASKS).flatMap(({ line, task }) => {
      const station = line.stationAt(task.stationId);

      return station
        ? [
            {
              id: task.id.value,
              title: task.title.value,
              ...(context.kind === 'chat' && { line: line.key.value }),
              station: station.key.value,
              createdAt: task.createdAt.toISOString(),
              description: excerptOf(task.description, EXCERPT_LENGTH),
              lastNote: excerptOf(task.lastNote, EXCERPT_LENGTH),
            },
          ]
        : [];
    });

    return {
      tasks,
      more:
        listed.length > MAX_TASKS ||
        tasks.length < Math.min(listed.length, MAX_TASKS),
    };
  }

  private async onLineOf({
    taskId,
    stationId,
  }: TaskToolContext): Promise<readonly Listed[]> {
    const line = await this.lines.findByStation(stationId);

    if (!line) {
      throw new UnknownStationError(stationId.value);
    }

    const newest = await this.tasks.newest(line.id, taskId, MAX_TASKS + 1);

    return newest.map((task) => ({ line, task }));
  }

  private async ofTeam({
    teamId,
  }: ChatToolContext): Promise<readonly Listed[]> {
    const lines = await this.lines.ofTeam(teamId);
    const each = await Promise.all(
      lines.map(async (line) =>
        (await this.tasks.newest(line.id, null, MAX_TASKS + 1)).map((task) => ({
          line,
          task,
        })),
      ),
    );

    return each
      .flat()
      .sort(
        (one, other) =>
          other.task.createdAt.getTime() - one.task.createdAt.getTime() ||
          other.task.id.value.localeCompare(one.task.id.value),
      );
  }
}
