import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type {
  FollowedTask,
  FollowedTasksReaderPort,
} from '@work/application/ports/followed-tasks-reader.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { SavepointPort } from '@work/application/ports/savepoint.port';
import type {
  TaskReaderPort,
  TaskSummary,
} from '@work/application/ports/task-reader.port';
import {
  followedTaskState,
  type FollowedTaskFacts,
  type FollowedTaskState,
} from '@work/domain/services/followed-task-state';

// A task that asks the agent comes first, then the oldest one.
const SHOWN = 30;

export interface FollowedTasksOverview {
  readonly tasks: readonly FollowedTaskOverview[];
  // How many open tasks it has beside these.
  readonly more: number;
}

export interface FollowedTaskOverview {
  readonly id: string;
  readonly title: string;
  readonly line: string;
  readonly station: string;
  readonly state: FollowedTaskState;
  readonly pullRequests: readonly string[];
}

const askOf = ({ awaitingReview }: TaskSummary): FollowedTaskFacts['ask'] => {
  if (!awaitingReview) {
    return null;
  }

  if (awaitingReview.ask?.approval?.open) {
    return 'approval';
  }

  return awaitingReview.ask?.connectionAsk?.met === false
    ? 'connection'
    : 'question';
};

/** How the open tasks of an agent stand. It reads only what Spotlight keeps, so it costs no run. */
export class FollowedTasks {
  constructor(
    private readonly followed: FollowedTasksReaderPort,
    private readonly tasks: Pick<TaskReaderPort, 'onBoard'>,
    private readonly lines: Pick<LineMapsPort, 'ofTeam'>,
    private readonly savepoint: SavepointPort,
    private readonly logger: LoggerPort,
  ) {}

  // Without it the agent still starts: it can ask for its tasks later.
  async overviewToBrief(
    agent: AgentId,
    team: TeamId,
  ): Promise<FollowedTasksOverview | null> {
    try {
      return await this.savepoint.inSavepoint(() =>
        this.overviewFor(agent, team),
      );
    } catch (error) {
      this.logger.warn(
        { err: error, agentId: agent.value },
        'Briefing the agent without its open tasks, which could not be read',
      );
      return null;
    }
  }

  // Null for an agent that is the default agent of no line that has open tasks: it knows its own tasks from its chats.
  async overviewFor(
    agent: AgentId,
    team: TeamId,
  ): Promise<FollowedTasksOverview | null> {
    const followed = await this.followed.openOf(agent);

    if (!followed.some((each) => each.forLine)) {
      return null;
    }

    const shown = [...followed]
      .sort((one, other) => +other.asksItsAgent - +one.asksItsAgent)
      .slice(0, SHOWN);
    const [summaries, lines] = await Promise.all([
      this.tasks.onBoard(
        team,
        shown.map((each) => each.id),
      ),
      this.lines.ofTeam(team),
    ]);
    const stations = new Map(
      lines.flatMap((line) =>
        line.stations.map(
          (station) => [station.id.value, { line, station }] as const,
        ),
      ),
    );
    const byId = new Map(summaries.map((each) => [each.id, each] as const));

    const tasks = shown.flatMap((each) => {
      const summary = byId.get(each.id.value);
      const at = summary && stations.get(summary.stationId);

      return summary && at
        ? [
            this.overviewOf(each, summary, {
              line: at.line.key.value,
              station: at.station.key.value,
            }),
          ]
        : [];
    });

    return { tasks, more: followed.length - shown.length };
  }

  private overviewOf(
    followed: FollowedTask,
    summary: TaskSummary,
    at: Pick<FollowedTaskOverview, 'line' | 'station'>,
  ): FollowedTaskOverview {
    return {
      id: summary.id,
      title: summary.title,
      ...at,
      state: followedTaskState({
        onHold: summary.hold !== null,
        asksItsAgent: followed.asksItsAgent,
        ask: askOf(summary),
        runNotStarted: summary.runNotStarted !== null,
        blocked: summary.blocked,
        running: summary.running,
      }),
      pullRequests: summary.pullRequests,
    };
  }
}
