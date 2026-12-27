import { AgentPushNotKeptError } from '@maintenance/application/errors/agent-push-not-kept.error';
import type { CorrectionsWithoutRunPort } from '@maintenance/application/ports/corrections-without-run.port';
import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { SaidReview } from '@maintenance/application/ports/missed-reviews.port';
import type { PeoplePort } from '@maintenance/application/ports/people.port';
import type { PullRequestMergesPort } from '@maintenance/application/ports/pull-request-merges.port';
import type {
  CorrectedRun,
  CorrectedTask,
  PersonNote,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import {
  groupedTaskOf,
  startedAtItsEnd,
} from '@maintenance/application/services/sorting-at-task-end';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { reviewedHandOverOf } from '@maintenance/domain/services/agent-review';
import {
  type OutsideCause,
  outsideCauseOfMessage,
} from '@maintenance/domain/services/outside-cause';
import {
  correctedWorkOf,
  producingRunOf,
  withoutRunReasonOf,
} from '@maintenance/domain/services/producing-run';
import {
  passedBackWordsOf,
  passesOn,
  sentBackRunOf,
} from '@maintenance/domain/services/sent-back-run';
import { afterOneMoreOpen } from '@maintenance/domain/services/sorting-rounds';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { CorrectionPair } from '@maintenance/domain/value-objects/correction-pair.vo';
import { CorrectionPlace } from '@maintenance/domain/value-objects/correction-place.vo';
import {
  revertKeyOf,
  revertTextOf,
} from '@maintenance/domain/value-objects/correction-revert';
import {
  type CorrectionSource,
  reviewKeyOf,
} from '@maintenance/domain/value-objects/correction-source';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface ReviewComment {
  readonly workspaceId: WorkspaceId;
  readonly pullRequest: string;
  readonly repository: string;
  readonly commentId: number;
  readonly body: string;
  readonly path: string;
  readonly lines: { readonly start: number; readonly end: number } | null;
  readonly outside: boolean;
  readonly reviewedHead: string | null;
  readonly at: Date;
}

export interface SubmittedReview {
  readonly workspaceId: WorkspaceId;
  readonly pullRequest: string;
  readonly repository: string;
  readonly reviewId: number;
  readonly body: string;
  // An approval asks for no change, whatever its body says.
  readonly approves: boolean;
  readonly outside: boolean;
  readonly reviewedHead: string | null;
  readonly at: Date;
}

// The review a person submitted, at GitHub's time or else when Spotlight heard of it; null for a bot's or one off a repository.
export const submittedReviewOf = (
  said: SaidReview,
  heardAt: Date,
): SubmittedReview | null => {
  const repository = PullRequestUrl.of(said.pullRequest).repository;

  return said.byBot || !repository
    ? null
    : {
        workspaceId: said.workspaceId,
        pullRequest: said.pullRequest,
        repository: repository.value,
        reviewId: said.reviewId,
        body: said.body,
        approves: said.state === 'approved',
        outside: said.outside,
        reviewedHead: said.commitId,
        at: said.submittedAt ?? heardAt,
      };
};

export interface PersonPush {
  readonly workspaceId: WorkspaceId;
  readonly pullRequest: string;
  readonly repository: string;
  readonly head: string;
  readonly at: Date;
}

export type AgentPush = PersonPush;

export const AGENT_PUSH_KEPT_WITHIN_MS = 2 * 60_000;

export interface PullRequestRevert {
  readonly workspaceId: WorkspaceId;
  readonly pullRequest: string;
  readonly repository: string;
  readonly revertedBy: string;
  // Why, as the description of the revert says, when it says more than what it reverts.
  readonly reason: string | null;
  readonly at: Date;
}

export interface StationPassBack {
  readonly taskId: TaskId;
  readonly runId: RunId;
  readonly from: StationId;
  readonly to: StationId;
  readonly at: Date;
}

interface Recorded {
  readonly source: CorrectionSource;
  readonly key: string;
  readonly text: string | null;
  readonly place: CorrectionPlace | null;
  readonly pair: CorrectionPair | null;
  readonly reviewedHead: string | null;
  readonly notePosition: number | null;
  readonly author: UserId | null;
  readonly at: Date;
  readonly outside?: OutsideCause | null;
  readonly reverted?: PullRequestUrl | null;
}

// What a person writes on a task: a message, or an answer to what its agent asked.
const SAID_BY_A_PERSON: ReadonlySet<string> = new Set(['message', 'answered']);

// A person moved the task to its last station. Refusing a tool call decides nothing: the task goes on.
const DECIDING_ACTION = 'accepted';

const ACTED_AS: Readonly<Partial<Record<string, 'sent-back' | 'held'>>> = {
  'sent-back': 'sent-back',
  'held-as-wrong': 'held',
};

const noteKey = (position: number): string => `note:${position}`;

export class RecordCorrections {
  constructor(
    private readonly work: WorkPort,
    private readonly people: PeoplePort,
    private readonly lines: LinesPort,
    private readonly corrections: CorrectionRepository,
    private readonly withoutRun: CorrectionsWithoutRunPort,
    private readonly groupings: TaskGroupingRepository,
    private readonly ids: IdGeneratorPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
    private readonly clock: ClockPort,
    private readonly merges: PullRequestMergesPort,
  ) {}

  async noted(
    taskId: TaskId,
    position: number,
    noteKind: string,
  ): Promise<void> {
    if (!SAID_BY_A_PERSON.has(noteKind)) {
      return;
    }

    const task = await this.work.task(taskId);
    const note = await this.work.message(taskId, position);

    if (!task || !note || !(await this.inside(task, note))) {
      return;
    }

    const outside = outsideCauseOfMessage(
      note.text,
      noteKind === 'answered'
        ? await this.work.stopAnswered(taskId, position)
        : null,
    );

    await this.recorded(task, { ...this.fromNote(note, 'message'), outside });
  }

  async actedOn(input: {
    taskId: TaskId;
    action: string;
    by: UserId;
    at: Date;
    notePosition: number | null;
  }): Promise<void> {
    if (input.action === DECIDING_ACTION) {
      await this.decided(input.taskId);
      return;
    }

    const source = ACTED_AS[input.action];

    if (source !== undefined) {
      await this.actedAs(
        input.taskId,
        source,
        input.by,
        input.at,
        input.notePosition,
      );
    }
  }

  held(taskId: TaskId, by: UserId, at: Date): Promise<void> {
    return this.actedAs(taskId, 'held', by, at);
  }

  async commented(comment: ReviewComment): Promise<void> {
    const task = await this.reviewedTask(
      comment,
      `comment:${comment.commentId}`,
    );

    if (!task) {
      return;
    }

    await this.recorded(task, {
      source: 'review-comment',
      key: `comment:${comment.commentId}`,
      text: comment.body,
      place: CorrectionPlace.of({
        repository: Repository.of(comment.repository),
        path: comment.path,
        lines: comment.lines,
      }),
      pair: null,
      reviewedHead: comment.reviewedHead,
      notePosition: null,
      author: null,
      at: comment.at,
    });
  }

  async reviewed(review: SubmittedReview): Promise<void> {
    const key = reviewKeyOf(review.reviewId);

    if (review.approves) {
      this.skipped(review, key, 'approval');
      return;
    }

    if (!nonEmpty(review.body.trim())) {
      this.skipped(review, key, 'empty-review-body');
      return;
    }

    const task = await this.reviewedTask(review, key);

    if (!task) {
      return;
    }

    await this.recorded(task, {
      source: 'review-comment',
      key,
      text: review.body,
      place: CorrectionPlace.of({
        repository: Repository.of(review.repository),
      }),
      pair: null,
      reviewedHead: review.reviewedHead,
      notePosition: null,
      author: null,
      at: review.at,
    });
  }

  async pushed(push: PersonPush): Promise<void> {
    const task = await this.taskOf(
      push.workspaceId,
      push.pullRequest,
      push.repository,
    );

    if (!task) {
      return;
    }

    const before = await this.work.pushedHead(task.id, push.repository);

    if (!nonEmpty(before) || before === push.head) {
      return;
    }

    const repository = Repository.of(push.repository);

    await this.recorded(task, {
      source: 'push',
      key: `push:${push.repository}:${push.head}`,
      text: null,
      place: CorrectionPlace.of({ repository }),
      pair: CorrectionPair.of({ repository, before, after: push.head }),
      reviewedHead: null,
      notePosition: null,
      author: null,
      at: push.at,
    });
  }

  async agentPushed(push: AgentPush): Promise<void> {
    const task = await this.taskOf(
      push.workspaceId,
      push.pullRequest,
      push.repository,
    );

    if (!task) {
      return;
    }

    if ((await this.work.pushedHead(task.id, push.repository)) !== push.head) {
      if (
        this.clock.now().getTime() - push.at.getTime() <
        AGENT_PUSH_KEPT_WITHIN_MS
      ) {
        throw new AgentPushNotKeptError(task.id.value, push.head);
      }

      return;
    }

    const repository = Repository.of(push.repository);

    for (const awaiting of await this.corrections.awaitingAgentPush(task.id)) {
      const answered = awaiting.answered(repository, push.head);

      if (answered !== awaiting) {
        await this.corrections.save(answered);
      }
    }
  }

  async reverted(revert: PullRequestRevert): Promise<void> {
    const task = await this.taskOf(
      revert.workspaceId,
      revert.pullRequest,
      revert.repository,
    );

    if (!task) {
      return;
    }

    const said = {
      by: PullRequestUrl.of(revert.revertedBy),
      reason: revert.reason,
    };
    const madeAt = (
      await this.merges.mergedAt(revert.workspaceId, [said.by])
    ).get(said.by.value);

    await this.recorded(task, {
      source: 'revert',
      key: revertKeyOf(said.by),
      text: revertTextOf(said),
      reverted: PullRequestUrl.of(revert.pullRequest),
      place: CorrectionPlace.of({
        repository: Repository.of(revert.repository),
      }),
      pair: null,
      reviewedHead: null,
      notePosition: null,
      author: null,
      // Every later update of the pull request names its revert too, so that time may lie after the revert: the correction is never younger than the revert itself, or it would open a fix again that landed since.
      at: madeAt && madeAt.getTime() < revert.at.getTime() ? madeAt : revert.at,
    });
  }

  async passed(pass: StationPassBack): Promise<void> {
    const task = await this.work.task(pass.taskId);
    const line = task && (await this.lines.line(task.lineId));

    if (!task || !line) {
      return;
    }

    const trigger = (await this.work.triggersOf([pass.runId])).get(
      pass.runId.value,
    );
    const stations = line.stations.map((each) => each.id);
    const words = trigger ? passedBackWordsOf(stations, pass, trigger) : null;

    if (words !== null) {
      await this.passedBack(task, pass, words);
      return;
    }

    const reviewed = trigger && reviewedHandOverOf(stations, pass, trigger);

    if (!reviewed) {
      return;
    }

    const note = firstOf(await this.work.handoverNotes([pass.runId]));

    if (!note || !nonEmpty(note.text.trim())) {
      return;
    }

    await this.recordedOn(
      task,
      {
        runId: reviewed.runId,
        lineId: line.id,
        stationId: reviewed.stationId,
      },
      {
        outside: null,
        source: 'agent-review',
        key: `agent-review:${pass.runId.value}`,
        text: note.text,
        place: null,
        pair: null,
        reviewedHead: null,
        notePosition: note.position,
        author: null,
        at: note.at,
      },
    );
  }

  // A person's words that the station passed on back up the line correct the work of the station it passed them to, as a send-back does.
  private async passedBack(
    task: CorrectedTask,
    pass: StationPassBack,
    position: number,
  ): Promise<void> {
    const found = await this.corrections.withKey(task.id, noteKey(position));

    if (
      !found ||
      !passesOn(found.source) ||
      !found.stationId.equals(pass.from)
    ) {
      return;
    }

    const run = sentBackRunOf(await this.work.producingRuns(task.id), {
      to: pass.to,
      at: found.at,
    });
    const moved = run ? found.attributedTo(run) : found;

    if (moved === found) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      await this.corrections.save(moved);
      // A pattern it is in already moves it on the next attribution pass.
      await this.corrections.attributeAgain([moved.id]);
    });
  }

  async decided(taskId: TaskId): Promise<void> {
    const task = await this.work.task(taskId);

    if (!task) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const found = await this.groupings.ofTaskLocked(taskId);

      if (!found) {
        await this.groupings.add(TaskGrouping.decided(groupedTaskOf(task)));
        return;
      }

      const again = found.decidedAgain();

      if (again !== found) {
        await this.groupings.save(again);
      }
    });
  }

  // The task finished: with no pull request, nothing else may ever decide it.
  async finished(taskId: TaskId): Promise<void> {
    await this.transaction.inTransaction(async () => {
      if (!(await this.groupings.ofTaskLocked(taskId))) {
        await startedAtItsEnd(
          { work: this.work, groupings: this.groupings },
          taskId,
          (await this.corrections.ofTask(taskId)).filter(
            (each) => !each.classified,
          ),
        );
      }
    });
  }

  private async actedAs(
    taskId: TaskId,
    source: 'sent-back' | 'held',
    by: UserId,
    at: Date,
    notePosition: number | null = null,
  ): Promise<void> {
    const task = await this.work.task(taskId);
    // Events recorded before they named their note, and holds, find it by its time.
    const note =
      notePosition === null
        ? await this.work.personNoteAt(taskId, by, at)
        : await this.work.saidWith(taskId, notePosition);

    if (!task || !note || !(await this.inside(task, note))) {
      return;
    }

    const found = await this.corrections.withKey(
      taskId,
      noteKey(note.position),
    );

    if (found) {
      const acted = found.as(source);

      if (acted !== found) {
        await this.transaction.inTransaction(async () => {
          await this.corrections.save(acted);

          if (acted.causeReadAfterRecording && !found.causeReadAfterRecording) {
            await this.corrections.readCauseLater(acted.id);
          }
        });
      }
      return;
    }

    await this.recorded(
      task,
      // Spotlight may hear of the act before the message itself: a bare retry is no correction either way.
      {
        ...this.fromNote(note, source),
        outside: outsideCauseOfMessage(note.text, null),
      },
      source === 'sent-back' ? await this.sentBackRun(task, note) : null,
    );
  }

  private async recorded(
    task: CorrectedTask,
    recorded: Recorded,
    sentBack: CorrectedRun | null = null,
  ): Promise<void> {
    const run =
      sentBack ??
      (await this.producingRun(task, recorded)) ??
      (await this.work.agentRunBefore(task.id, recorded.at));

    if (run?.lineId) {
      await this.recordedOn(
        task,
        { runId: run.runId, lineId: run.lineId, stationId: run.stationId },
        recorded,
      );
      return;
    }

    // The run that did the work is known, so no other run takes the correction.
    const reason = run
      ? 'station-deleted'
      : withoutRunReasonOf(
          await this.work.producingRuns(task.id),
          correctedWorkOf(recorded),
        );

    // One recorded while its station was still there counts already.
    if (
      reason === null ||
      (await this.corrections.withKey(task.id, recorded.key))
    ) {
      return;
    }

    this.logger.warn(
      {
        taskId: task.id.value,
        source: recorded.source,
        key: recorded.key,
        reviewedHead: recorded.reviewedHead,
        reason,
      },
      'Kept a correction no run could take',
    );
    await this.withoutRun.add({
      workspaceId: task.workspaceId,
      teamId: task.teamId,
      lineId: task.lineId,
      taskId: task.id,
      source: recorded.source,
      key: recorded.key,
      reviewedHead: recorded.reviewedHead,
      reason,
      at: recorded.at,
    });
  }

  private async recordedOn(
    task: CorrectedTask,
    run: CorrectedRun & { readonly lineId: LineId },
    recorded: Recorded,
  ): Promise<Correction | null> {
    return this.transaction.inTransaction(async () => {
      if (await this.corrections.withKey(task.id, recorded.key)) {
        return null;
      }

      const added = Correction.noted({
        id: CorrectionId.of(this.ids.generate()),
        workspaceId: task.workspaceId,
        teamId: task.teamId,
        lineId: run.lineId,
        stationId: run.stationId,
        taskId: task.id,
        runId: run.runId,
        ...recorded,
      });

      await this.corrections.add(added);

      // Whether the base moved under the run's push is read by commit order on GitHub afterwards, so recording never waits on GitHub.
      if (added.causeReadAfterRecording) {
        await this.corrections.readCauseLater(added.id);
      }

      await this.withoutRun.remove({
        taskId: task.id,
        key: recorded.key,
      });

      const grouping = await this.groupings.ofTaskLocked(task.id);

      if (!grouping) {
        // Spotlight can hear of the end of a task before it hears of what was said earlier.
        await startedAtItsEnd(
          { work: this.work, groupings: this.groupings },
          task.id,
          [added],
        );
      } else {
        const again = afterOneMoreOpen(grouping);

        if (again !== grouping) {
          await this.groupings.save(again);
        }
      }

      return added;
    });
  }

  // A send-back with a move corrects the last run of the station the task was moved to.
  private async sentBackRun(
    task: CorrectedTask,
    note: PersonNote,
  ): Promise<CorrectedRun | null> {
    const run =
      note.movedTo &&
      sentBackRunOf(await this.work.producingRuns(task.id), {
        to: note.movedTo,
        at: note.at,
      });

    return run
      ? { runId: run.runId, lineId: run.lineId, stationId: run.stationId }
      : null;
  }

  // A correction about the pull request's code belongs to the run that wrote it, not to the run it was said during.
  private async producingRun(
    task: CorrectedTask,
    recorded: Recorded,
  ): Promise<CorrectedRun | null> {
    const about = correctedWorkOf(recorded);
    const run =
      about && producingRunOf(await this.work.producingRuns(task.id), about);

    return run
      ? { runId: run.runId, lineId: run.lineId, stationId: run.stationId }
      : null;
  }

  private fromNote(note: PersonNote, source: CorrectionSource): Recorded {
    return {
      source,
      key: noteKey(note.position),
      text: note.text,
      place: null,
      pair: null,
      reviewedHead: null,
      notePosition: note.position,
      author: note.author,
      at: note.at,
    };
  }

  private async inside(
    task: CorrectedTask,
    note: PersonNote,
  ): Promise<boolean> {
    return (
      note.voice === 'person' &&
      note.author !== null &&
      (await this.people.viewerOf(task.teamId, note.author)) !== null
    );
  }

  private async reviewedTask(
    said: {
      readonly workspaceId: WorkspaceId;
      readonly pullRequest: string;
      readonly repository: string;
      readonly outside: boolean;
    },
    key: string,
  ): Promise<CorrectedTask | null> {
    if (said.outside) {
      this.skipped(said, key, 'outside-author');
      return null;
    }

    const task = await this.taskOf(
      said.workspaceId,
      said.pullRequest,
      said.repository,
    );

    if (!task) {
      this.skipped(said, key, 'no-task-on-a-line-of-the-repository');
    }

    return task;
  }

  private skipped(
    said: { readonly workspaceId: WorkspaceId; readonly pullRequest: string },
    key: string,
    reason: string,
  ): void {
    this.logger.info(
      {
        workspaceId: said.workspaceId.value,
        pullRequest: said.pullRequest,
        key,
        reason,
      },
      'Did not record review feedback as a correction',
    );
  }

  private async taskOf(
    workspaceId: WorkspaceId,
    pullRequest: string,
    repository: string,
  ): Promise<CorrectedTask | null> {
    const taskId = await this.work.taskWithPullRequest(
      workspaceId,
      pullRequest,
    );
    const task = taskId && (await this.work.task(taskId));
    const line = task && (await this.lines.line(task.lineId));

    return task && line?.repositories.includes(repository) ? task : null;
  }
}
