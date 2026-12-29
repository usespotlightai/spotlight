import type { RunJournalReadingsPort } from '@runs/application/ports/run-journal-readings.port';
import type {
  RunTurnsPort,
  TurnFacts,
} from '@runs/application/ports/run-turns.port';
import type { RunsPort } from '@runs/application/ports/runs.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunCheckoutsMapper } from '@work/application/mappers/run-checkouts.mapper';
import type { LifecycleHooksPort } from '@work/application/ports/lifecycle-hooks.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import type { TaskViewsPort } from '@work/application/ports/task-views.port';
import type { ClaimEvidence } from '@work/application/services/claim-evidence.service';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import type { LineResuming } from '@work/application/services/line-resuming.service';
import type { ResumeTaskRun } from '@work/application/services/resume-task-run.service';
import { RunsTranslation } from '@work/application/services/run-ending-reactions';
import type { RunRouting } from '@work/application/services/run-routing.service';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { holdEndFor } from '@work/domain/services/hold-end-for';
import { TurnDecision } from '@work/domain/services/turn-decision';
import { AwaitedTurn } from '@work/domain/value-objects/awaited-turn.vo';
import { Handover } from '@work/domain/value-objects/handover.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { RunResult } from '@work/domain/value-objects/run-result.vo';

export class TakeTurn {
  constructor(
    private readonly turns: RunTurnsPort,
    private readonly runs: RunsPort,
    private readonly dispatches: DispatchRepository,
    private readonly tasks: TaskRepository,
    private readonly lines: LineMapsPort,
    private readonly journals: RunJournalReaderPort,
    private readonly taskViews: TaskViewsPort,
    private readonly hooks: LifecycleHooksPort,
    private readonly files: FilesLoader,
    private readonly routing: RunRouting,
    private readonly readings: RunJournalReadingsPort,
    private readonly resuming: ResumeTaskRun,
    private readonly lineResuming: LineResuming,
    private readonly claims: ClaimEvidence,
  ) {}

  async take(runId: RunId, attempt: number): Promise<void> {
    const turn = await this.turns.turnOf(runId, attempt);

    if (!turn) {
      return;
    }

    const dispatch = await this.dispatches.find(runId);
    const subject = dispatch?.subject;
    const task =
      subject?.kind === 'task' ? await this.tasks.find(subject.taskId) : null;

    if (subject?.kind !== 'task' || !task?.hasCurrentRun(runId)) {
      await this.runs.finish(runId, attempt);
      return;
    }

    const awaited = AwaitedTurn.of(runId, attempt);

    if (task.awaitedTurn?.equals(awaited)) {
      await this.runs.keep(runId, attempt);
      return;
    }

    if (!task.isAtRevision(subject.revision)) {
      throw new InconsistentStateError(
        'task',
        'holds a run with a revision that the task has since moved on from',
      );
    }

    const line = await this.lines.findByStation(task.stationId);
    const outcome = RunsTranslation.result(turn.outcome);

    if (task.drivenByAPerson(runId)) {
      const resumed = await this.resumedByTheAgent(task, line, turn, outcome);

      if (resumed) {
        await this.tasks.save(resumed);
        await this.runs.finish(runId, attempt);
        return;
      }
    }

    const handover =
      turn.handover && !task.drivenByAPerson(runId)
        ? await this.submitted(
            task,
            runId,
            RunsTranslation.handover(turn.handover),
          )
        : null;
    const lastWords = handover
      ? null
      : this.readings.lastWordsIn(
          await this.journals.attemptsOfRun(runId),
          task.lastPersonNoteAt,
        );
    const unbacked = outcome.handsOver
      ? await this.claims.unbackedIn(runId, handover, task, line, lastWords)
      : [];
    // Hooks can take a while to answer, and a person can stop the run meanwhile.
    const latest = await this.turns.turnOf(runId, attempt);

    if (!latest) {
      return;
    }

    const decision = TurnDecision.after({
      task,
      line,
      outcome,
      handover,
      lastWords,
      stopRequested: latest.stopRequested,
      unbacked,
    });

    if (decision.kind === 'resume') {
      await this.resuming.resume({
        task,
        line,
        runId,
        attempt,
        because: 'messages',
        checkouts: RunCheckoutsMapper.toRun(decision.checkouts),
      });
      return;
    }

    await this.files.takenIn(task.workspaceId, handover?.attachments ?? []);

    if (decision.kind === 'keep') {
      await this.tasks.save(
        task.awaitTurn({
          turn: AwaitedTurn.of(runId, attempt, handover?.suggestion() ?? null),
          note: this.routing.questionOf(decision.handover, line, runId),
          session: RunsTranslation.session(turn.session),
          runner: turn.reportedBy,
          runAsked: decision.runAsked,
        }),
      );
      await this.runs.keep(runId, attempt);
      return;
    }

    await this.tasks.save(await this.routed(task, line, turn, decision));
    await this.runs.finish(runId, attempt);
  }

  private async resumedByTheAgent(
    task: Task,
    line: LineMap | null,
    turn: TurnFacts,
    outcome: RunResult,
  ): Promise<Task | null> {
    const hold = task.openHold;
    const asked =
      turn.handover &&
      line &&
      hold &&
      !turn.stopRequested &&
      outcome.handsOver &&
      task.unacknowledged.length === 0
        ? holdEndFor(
            RunsTranslation.handover(turn.handover),
            line,
            task.stationId,
          )
        : null;

    if (!asked || !hold || !line || !turn.handover) {
      return null;
    }

    const session = RunsTranslation.session(turn.session);
    const recorded = session
      ? task.recordSession(turn.runId, session, turn.reportedBy)
      : task;

    return this.lineResuming.resumed(recorded, line, {
      by: hold.by,
      next: asked.next,
      to: asked.to,
      verdict: null,
      summary: RunsTranslation.handover(turn.handover).note || null,
      endingTurn: turn.runId,
    });
  }

  private routed(
    task: Task,
    line: LineMap | null,
    turn: TurnFacts,
    decision: Extract<TurnDecision, { kind: 'route' }>,
  ): Promise<Task> {
    const session = RunsTranslation.session(turn.session);
    const recorded = session
      ? task.recordSession(turn.runId, session, turn.reportedBy)
      : task;

    return this.routing.routed(decision.handover, recorded, line, turn.runId);
  }

  private async submitted(
    task: Task,
    runId: RunId,
    handover: Handover,
  ): Promise<Handover> {
    const view = await this.taskViews.of(task.id.value, runId.value);

    if (!view) {
      return handover;
    }

    const decision = await this.hooks.before(view, {
      on: 'handover.submitting',
      to: handover.next === '' ? null : handover.next,
      note: handover.note,
    });

    return decision.kind === 'denied'
      ? handover.sentToReview(decision.reason)
      : handover;
  }
}
