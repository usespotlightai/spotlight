import type {
  StationRunsPlace,
  StationRunUsage,
  StationRunUsagePort,
} from '@insights/application/ports/station-run-usage.port';
import type {
  LatestRunsRead,
  RunsAfterRead,
  RunsBeforeRead,
  UsageRunsPlace,
  UsageRunsPort,
} from '@maintenance/application/ports/usage-runs.port';
import type { UsageRun } from '@maintenance/domain/value-objects/usage-run';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

const placeOf = (place: UsageRunsPlace): StationRunsPlace => ({
  workspaceId: place.workspaceId.value,
  teamId: place.teamId.value,
  stationId: place.stationId.value,
});

const usageRunOf = (run: StationRunUsage): UsageRun => ({
  runId: RunId.of(run.runId),
  taskId: TaskId.of(run.taskId),
  beganAt: run.beganAt,
  accepted: run.accepted,
  cost: run.cost,
  tokens: run.tokens,
  context: run.context,
  model: run.model,
  effort: run.effort,
  agentFingerprint: run.agentFingerprint,
  skills: run.skills,
  skillsRead: run.skillsRead,
  memories: run.memories,
});

export class UsageRuns implements UsageRunsPort {
  constructor(private readonly runs: StationRunUsagePort) {}

  get baselineRuns(): number {
    return this.runs.baselineRuns;
  }

  async latest(
    place: UsageRunsPlace,
    read: LatestRunsRead,
  ): Promise<readonly UsageRun[]> {
    return (await this.runs.latest(placeOf(place), read)).map(usageRunOf);
  }

  async lastBefore(
    place: UsageRunsPlace,
    read: RunsBeforeRead,
  ): Promise<readonly UsageRun[]> {
    return (await this.runs.lastBefore(placeOf(place), read)).map(usageRunOf);
  }

  async firstAfter(
    place: UsageRunsPlace,
    read: RunsAfterRead,
  ): Promise<readonly UsageRun[]> {
    return (await this.runs.firstAfter(placeOf(place), read)).map(usageRunOf);
  }
}
