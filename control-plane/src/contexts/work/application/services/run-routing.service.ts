import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { PullRequestChecksPort } from '@work/application/ports/pull-request-checks.port';
import type { TaskPlacementsPort } from '@work/application/ports/task-placements.port';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { handedToRun } from '@work/application/services/handed-to-run';
import type { NewNote, Task } from '@work/domain/aggregates/task.aggregate';
import { HandoverFor } from '@work/domain/services/handover-for';
import { Placement } from '@work/domain/services/placement';
import { routeAfterRun } from '@work/domain/services/route-after-run';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { PullRequestChecks } from '@work/domain/value-objects/pull-request-checks.vo';
import { ResolvedHandover } from '@work/domain/value-objects/resolved-handover.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

const lineOf = (task: Task, line: LineMap | null): LineMap => {
  if (!line) {
    throw new InconsistentStateError(
      'task',
      `${task.id.value} is at a station of no line`,
    );
  }

  return line;
};

export class RunRouting {
  constructor(
    private readonly placements: TaskPlacementsPort,
    private readonly dispatch: TaskDispatching,
    private readonly clock: ClockPort,
    private readonly checks: PullRequestChecksPort,
  ) {}

  private async checksBeforeDone(
    handover: ResolvedHandover,
    task: Task,
  ): Promise<{
    read: readonly PullRequestChecks[];
    unread: readonly PullRequestUrl[];
  }> {
    const open = task.openPullRequests;

    if (handover.kind !== 'done' || open.length === 0) {
      return { read: [], unread: [] };
    }

    const read = await this.checks.onHeads(task.workspaceId, open);

    return {
      read,
      unread: open.filter(
        (each) => !read.some((checks) => checks.pullRequest.equals(each)),
      ),
    };
  }

  private newNoteOf(
    handover: ResolvedHandover,
    line: LineMap | null,
    run: RunId,
  ): NewNote {
    return {
      line,
      body: handover.body,
      notice: handover.notice ?? null,
      at: this.clock.now(),
      voice: Voice.station(run),
      attachments: handover.attachments,
      stopped: handover.stopped ?? false,
      raisedFor: ResolvedHandover.raisedFor(handover),
    };
  }

  questionOf(
    handover: ResolvedHandover,
    line: LineMap | null,
    run: RunId,
  ): NewNote {
    return {
      ...this.newNoteOf(handover, line, run),
      suggestsClosing: ResolvedHandover.suggestsClosing(handover),
    };
  }

  async routed(
    given: ResolvedHandover,
    task: Task,
    line: LineMap | null,
    run: RunId,
  ): Promise<Task> {
    const { read, unread } = await this.checksBeforeDone(given, task);
    const handover = HandoverFor.finishing(
      HandoverFor.unopened(given, {
        station: line?.stationAt(task.stationId) ?? null,
        pullRequests: task.pullRequests,
        drivenByAPerson: task.drivenByAPerson(run),
      }),
      task.abandonedPullRequests,
      read,
      unread,
    );
    const newNote = this.newNoteOf(handover, line, run);
    const routing = routeAfterRun(handover, line, task);

    if (routing.kind === 'finish') {
      return task.finishHere(run, routing.line, newNote);
    }

    if (routing.kind === 'detach') {
      const left = (
        routing.failure
          ? task.failed(routing.failure, newNote, run, lineOf(task, line))
          : task
      ).leaveRun(run, newNote.at);

      return handover.stopped ? left.runStoppedByAPerson(newNote.at) : left;
    }

    if (routing.kind === 'ask') {
      return routing.failure
        ? task.failed(routing.failure, newNote, run, lineOf(task, line))
        : routing.runAsked
          ? task.askedBy(this.questionOf(handover, line, run), run)
          : task.askedAbout(this.questionOf(handover, line, run), run);
    }

    const ranks = (await this.placements.placementsAt(routing.to.id)).map(
      (each) => each.rank,
    );
    const moved =
      routing.kind === 'advance'
        ? task.passedOn(
            run,
            routing.line,
            routing.to.id,
            Placement.entering('passed-on', ranks),
            newNote,
          )
        : task.moveAsDeferred(
            run,
            routing.line,
            routing.to.id,
            Placement.entering('deferred', ranks),
            { newNote, handover },
          );

    return handedToRun(this.dispatch, moved, routing.line);
  }
}
