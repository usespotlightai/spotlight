import type {
  StationAsksPort,
  StationAsksRead,
} from '@maintenance/application/ports/station-asks.port';
import type { UsageRunsPlace } from '@maintenance/application/ports/usage-runs.port';
import type {
  AskFollowUp,
  AsksRead,
  StationAsk,
} from '@maintenance/domain/value-objects/station-ask';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type {
  StationAskRow,
  StationAsksPort as WorkStationAsksPort,
} from '@work/application/ports/station-asks.port';

const followUpOf = (next: NonNullable<StationAskRow['next']>): AskFollowUp => {
  if (next.kind === 'asked') {
    return { kind: 'asked' };
  }

  return next.kind === 'passed'
    ? {
        kind: 'passed',
        move:
          next.move === null
            ? null
            : {
                byRun: next.move.by === 'run',
                toPosition: next.move.toPosition,
              },
      }
    : { kind: 'other' };
};

const askOf = (row: StationAskRow): StationAsk => ({
  runId: RunId.of(row.runId),
  taskId: TaskId.of(row.taskId),
  position: row.position,
  askedAt: row.askedAt,
  stationPosition: row.stationPosition,
  suggestsDone: row.suggestsDone,
  answer: row.answer,
  next:
    row.next === null
      ? null
      : {
          runId: row.next.runId === null ? null : RunId.of(row.next.runId),
          followUp: followUpOf(row.next),
        },
});

export class StationAsks implements StationAsksPort {
  constructor(private readonly asks: WorkStationAsksPort) {}

  async askedBetween(
    place: UsageRunsPlace,
    read: StationAsksRead,
  ): Promise<AsksRead> {
    const found = await this.asks.between(
      {
        workspaceId: place.workspaceId.value,
        teamId: place.teamId.value,
        stationId: place.stationId.value,
      },
      { after: read.after, until: read.until, cap: read.asks },
    );

    return found.cut
      ? { kind: 'cut', cap: { most: read.asks, of: 'asks' } }
      : { kind: 'read', asks: found.asks.map(askOf) };
  }
}
