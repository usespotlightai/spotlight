import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TaskPlacementsPort } from '@work/application/ports/task-placements.port';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { handedToRun } from '@work/application/services/handed-to-run';
import type { LineResuming } from '@work/application/services/line-resuming.service';
import type { HandMove, Task } from '@work/domain/aggregates/task.aggregate';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import { Placement } from '@work/domain/services/placement';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { Station } from '@work/domain/value-objects/station.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

// Moves a task in the name of a person, below another task of the station or on top.
export class HandMoving {
  constructor(
    private readonly placements: TaskPlacementsPort,
    private readonly dispatch: TaskDispatching,
    private readonly resuming: Pick<LineResuming, 'turnHeads'>,
    private readonly clock: ClockPort,
  ) {}

  async moved(
    task: Task,
    line: LineMap,
    to: Station,
    handMove: HandMove,
    below: TaskId | null = null,
  ): Promise<Task> {
    const others = (await this.placements.placementsAt(to.id)).filter(
      (each) => !each.id.equals(task.id),
    );
    const after = below ? others.find((each) => each.id.equals(below)) : null;

    if (below && !after) {
      throw new UnknownTaskError(below.value);
    }

    const placed = task.placeAt(
      line,
      to.id,
      Placement.below(
        others.map((each) => each.rank),
        after?.rank ?? null,
      ),
      {
        line,
        body: TaskNoteBody.movedTo(to.name, handMove.reason),
        at: this.clock.now(),
        voice: Voice.station(),
      },
      handMove,
      await this.resuming.turnHeads(task.openHold),
    );

    return placed.moved
      ? handedToRun(this.dispatch, placed.task, line)
      : placed.task;
  }
}
