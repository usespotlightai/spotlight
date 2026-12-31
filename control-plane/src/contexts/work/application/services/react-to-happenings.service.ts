import type {
  PullRequestAt,
  PullRequestPort,
} from '@github/application/ports/pull-request.port';
import type { MemberDirectoryPort } from '@identity/application/ports/member-directory.port';
import type { RunFactsPort } from '@runs/application/ports/run-facts.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  Happened,
  InboundAttachment,
} from '@work/application/contracts/happenings.contract';
import {
  HappenedMapper,
  type ReceivedHappening,
} from '@work/application/mappers/happened.mapper';
import { RunReadingMapper } from '@work/application/mappers/run-reading.mapper';
import type { AttachmentStorePort } from '@work/application/ports/attachment-store.port';
import type {
  HappeningReactionsPort,
  HappeningsReaction,
} from '@work/application/ports/happening-reactions.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { ProcessedEventsPort } from '@work/application/ports/processed-events.port';
import type { PullRequestReviewLocksPort } from '@work/application/ports/pull-request-review-locks.port';
import type { TaskPlacementsPort } from '@work/application/ports/task-placements.port';
import { ChannelReplies } from '@work/application/rendering/channel-replies';
import type { AgentTags } from '@work/application/services/agent-tags.service';
import {
  type ChannelAnswer,
  ChannelChats,
} from '@work/application/services/channel-chats.service';
import { correlatedTask } from '@work/application/services/correlated-task';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { handedToRun } from '@work/application/services/handed-to-run';
import {
  failedReactionOf,
  HELD,
  REACTED,
} from '@work/application/services/happenings-reaction';
import type { LineAgents } from '@work/application/services/line-agents.service';
import type { WorkAccess } from '@work/application/services/work-access.service';
import {
  type OpeningCandidates,
  Task,
} from '@work/domain/aggregates/task.aggregate';
import { NothingSaidError } from '@work/domain/exceptions/nothing-said.error';
import { ReopenedByNobodyError } from '@work/domain/exceptions/reopened-by-nobody.error';
import { TaskNotReopenableError } from '@work/domain/exceptions/task-not-reopenable.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import {
  closesReviewsOf,
  otherReviewsOf,
} from '@work/domain/services/mark-holders';
import { OutsideText } from '@work/domain/services/outside-text';
import { Placement } from '@work/domain/services/placement';
import {
  movedTo,
  type OpenedOn,
  type Outcome,
  ReactionFor,
} from '@work/domain/services/reaction-for';
import { TurnWait } from '@work/domain/services/turn-wait';
import { Anchor } from '@work/domain/value-objects/anchor.vo';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import { CorrelationKeys } from '@work/domain/value-objects/correlation-keys.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { ReviewRequest } from '@work/domain/value-objects/review-request.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

const anchorOf = (
  happened: ReceivedHappening,
  attachments: readonly Attachment[],
): Anchor | null =>
  happened.anchor ??
  (attachments.length > 0
    ? Anchor.of({ body: TaskNoteBody.fromInput('', attachments).value })
    : null);

type Reopening =
  | { readonly task: Task; readonly refused: null }
  | { readonly task: null; readonly refused: string };

const reopenedOrRefused = (reopen: () => Task): Reopening => {
  try {
    return { task: reopen(), refused: null };
  } catch (error) {
    if (error instanceof TaskNotReopenableError) {
      return { task: null, refused: ChannelReplies.taskCompleted };
    }

    if (error instanceof ReopenedByNobodyError) {
      return { task: null, refused: ChannelReplies.unknownPerson };
    }

    if (error instanceof NothingSaidError) {
      return { task: null, refused: ChannelReplies.nothingSaid };
    }

    throw error;
  }
};

type Reply =
  | { readonly on: 'channel'; readonly answer: ChannelAnswer }
  | {
      readonly on: 'pull-request';
      readonly at: PullRequestAt;
      readonly body: string;
    };

const inChannel = (answers: readonly ChannelAnswer[]): readonly Reply[] =>
  answers.map((answer) => ({ on: 'channel', answer }));

const pullRequestAt = (
  workspaceId: WorkspaceId,
  pullRequest: PullRequestUrl,
): PullRequestAt | null => {
  const { repository, number } = pullRequest;

  return repository && number !== null
    ? { workspaceId, repository, number }
    : null;
};

// Whether the author is outside is said of the author, not of what happened, and can be answered otherwise at another try.
const opensOf = ({ opens }: Happened): object | null =>
  opens?.review
    ? { ...opens, review: { ...opens.review, outside: undefined } }
    : opens;

// Texts as they were written, since one can come out converted at one try and as it was written at another.
const asWritten = (happened: Happened): Happened => {
  const { written, message, opens } = happened;

  return written
    ? {
        ...happened,
        message: message && {
          ...message,
          body: written.message ?? message.body,
        },
        opens: opens && {
          ...opens,
          description: written.description ?? opens.description,
        },
      }
    : happened;
};

// What is written around it is read again at each try, and can have grown.
const chatOf = ({ chat }: Happened): object | null | undefined =>
  chat && { ...chat, surroundings: undefined };

// Who wrote it is said of the author too, and a try before it was known must find the same.
const messageOf = ({ message }: Happened): object | null =>
  message && { ...message, fromRepository: undefined };

const identityOf = (happened: Happened): string =>
  JSON.stringify([
    happened.happening,
    happened.summary,
    happened.state,
    happened.correlationKeys,
    messageOf(happened),
    opensOf(happened),
    chatOf(happened),
    (happened.attachments ?? []).map((each) => each.name),
  ]);

export class ReactToHappenings implements HappeningReactionsPort {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly placements: TaskPlacementsPort,
    private readonly lines: LineMapsPort,
    private readonly dispatch: TaskDispatching,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly ids: IdGeneratorPort,
    private readonly members: Pick<MemberDirectoryPort, 'byEmail'>,
    private readonly files: AttachmentStorePort,
    private readonly processed: ProcessedEventsPort,
    private readonly logger: LoggerPort,
    private readonly channels: ChannelChats,
    private readonly runs: RunFactsPort,
    private readonly teams: Pick<WorkAccess, 'membersOf' | 'viewerOn'>,
    private readonly reviewLocks: PullRequestReviewLocksPort,
    private readonly pullRequests: Pick<PullRequestPort, 'comment'>,
    private readonly tags: Pick<AgentTags, 'tagged'>,
    private readonly lineAgents: Pick<LineAgents, 'lookAfter'>,
  ) {}

  async react(
    workspaceId: WorkspaceId,
    teamId: TeamId | null,
    happenings: readonly Happened[],
    receivedAs: string | null,
  ): Promise<HappeningsReaction> {
    try {
      return (await this.reactToEach(
        workspaceId,
        teamId,
        happenings,
        receivedAs,
      ))
        ? HELD
        : REACTED;
    } catch (error) {
      const failed = failedReactionOf(error);

      if (!failed) {
        throw error;
      }

      return failed;
    }
  }

  private async reactToEach(
    workspaceId: WorkspaceId,
    teamId: TeamId | null,
    happenings: readonly Happened[],
    receivedAs: string | null,
  ): Promise<boolean> {
    let held = false;

    for (const arrived of happenings) {
      const key = nonEmpty(arrived.occurrence)
        ? `occurrence\n${arrived.occurrence}`
        : nonEmpty(receivedAs)
          ? `${receivedAs}\n${identityOf(asWritten(arrived))}`
          : null;
      // The name it had while the converted text was part of it. A delivery can have been half handled then.
      const formerKey =
        arrived.written && !nonEmpty(arrived.occurrence) && nonEmpty(receivedAs)
          ? `${receivedAs}\n${identityOf(arrived)}`
          : null;
      const happened = this.received(workspaceId, arrived);

      if (!happened) {
        continue;
      }

      const reacted =
        (key !== null &&
          (await this.processed.wasProcessed(workspaceId, key))) ||
        (formerKey !== null &&
          (await this.processed.wasProcessed(workspaceId, formerKey)));

      if (!reacted) {
        if (key !== null && (await this.heldByATurn(workspaceId, happened))) {
          held = true;
          continue;
        }

        const attachments = (await this.keepsFilesOf(
          workspaceId,
          teamId,
          happened,
        ))
          ? await this.storedAttachments(workspaceId, happened.attachments)
          : [];

        // On a task, one note tells every agent that it tags.
        const addressees =
          !ChannelChats.reaches(happened) &&
          !ChannelChats.asks(happened) &&
          (await correlatedTask(
            this.tasks,
            workspaceId,
            happened.correlationKeys,
          ))
            ? [null]
            : await this.channels.addresseesOf(workspaceId, happened);

        // The key of the whole comes with the last, so another try finds the agents that did not hear it yet.
        for (const [at, to] of addressees.entries()) {
          const heardKey =
            key === null || at === addressees.length - 1 || !to
              ? key
              : `${key}\n${to.value}`;

          const replies = await this.transaction.inTransaction(async () =>
            heardKey === null ||
            (await this.processed.markProcessed(
              workspaceId,
              heardKey,
              this.clock.now(),
            ))
              ? this.reactTo(workspaceId, teamId, happened, attachments, to)
              : [],
          );

          for (const reply of replies) {
            await this.replied(reply);
          }
        }
      }

      if (await this.closeOtherReviews(workspaceId, happened, key)) {
        held = true;
      }
    }

    return held;
  }

  private async replied(reply: Reply): Promise<void> {
    if (reply.on === 'channel') {
      await this.channels.answer(reply.answer);
      return;
    }

    try {
      await this.pullRequests.comment(reply.at, reply.body);
    } catch (error) {
      this.logger.warn(
        {
          err: error,
          workspaceId: reply.at.workspaceId.value,
          repository: reply.at.repository.value,
          pullRequest: reply.at.number,
        },
        'Could not reply on a pull request',
      );
    }
  }

  private async lockReviewsClosedBy(
    workspaceId: WorkspaceId,
    happened: ReceivedHappening,
  ): Promise<void> {
    const closed = happened.payload.closedPullRequest ?? null;

    if (closed && closesReviewsOf(happened.correlationKeys, closed)) {
      await this.reviewLocks.lock(workspaceId, closed);
    }
  }

  private async closeOtherReviews(
    workspaceId: WorkspaceId,
    happened: ReceivedHappening,
    key: string | null,
  ): Promise<boolean> {
    const { correlationKeys } = happened;
    const closed = happened.payload.closedPullRequest ?? null;

    if (!closed || !closesReviewsOf(correlationKeys, closed)) {
      return false;
    }

    const others = await this.transaction.inTransaction(async () => {
      await this.reviewLocks.lock(workspaceId, closed);

      return otherReviewsOf(
        await correlatedTask(this.tasks, workspaceId, correlationKeys),
        await this.tasks.reviewsOf(workspaceId, closed),
      );
    });
    let held = false;

    for (const other of others) {
      const otherKey = key === null ? null : `${key}\n${other.id.value}`;

      if (
        otherKey !== null &&
        (await this.processed.wasProcessed(workspaceId, otherKey))
      ) {
        continue;
      }

      if (otherKey !== null && (await this.heldTask(other))) {
        held = true;
        continue;
      }

      await this.transaction.inTransaction(async () => {
        await this.reviewLocks.lock(workspaceId, closed);

        if (
          otherKey !== null &&
          !(await this.processed.markProcessed(
            workspaceId,
            otherKey,
            this.clock.now(),
          ))
        ) {
          return;
        }

        const task = (await this.tasks.reviewsOf(workspaceId, closed)).find(
          (each) => each.id.equals(other.id),
        );

        if (task) {
          await this.receivedBy(task, happened, []);
        }
      });
    }

    return held;
  }

  private async heldByATurn(
    workspaceId: WorkspaceId,
    happened: ReceivedHappening,
  ): Promise<boolean> {
    return this.heldTask(
      await correlatedTask(this.tasks, workspaceId, happened.correlationKeys),
    );
  }

  private async heldTask(task: Task | null): Promise<boolean> {
    const run = task?.currentRunId
      ? firstOf(await this.runs.of([task.currentRunId]))
      : undefined;

    return run?.suspendedAt
      ? TurnWait.holdsHappening(
          RunReadingMapper.turn(run.turn),
          this.clock.now().getTime() - run.suspendedAt.getTime(),
        )
      : false;
  }

  private received(
    workspaceId: WorkspaceId,
    happened: Happened,
  ): ReceivedHappening | null {
    try {
      return HappenedMapper.toReceivedHappening(happened);
    } catch (error) {
      this.logger.warn(
        {
          workspaceId: workspaceId.value,
          happening: happened.happening,
          reason: error instanceof Error ? error.message : String(error),
        },
        'Left a happening that does not read as one',
      );

      return null;
    }
  }

  // The files of a reply that nobody here takes stay where people put them.
  private async keepsFilesOf(
    workspaceId: WorkspaceId,
    teamId: TeamId | null,
    happened: ReceivedHappening,
  ): Promise<boolean> {
    return (
      happened.attachments.length > 0 &&
      (!happened.continuesChat ||
        happened.opens !== null ||
        ChannelChats.reaches(happened) ||
        ChannelChats.asks(happened) ||
        (await correlatedTask(
          this.tasks,
          workspaceId,
          happened.correlationKeys,
        )) !== null ||
        this.channels.takesReply(workspaceId, teamId, happened))
    );
  }

  private async storedAttachments(
    workspaceId: WorkspaceId,
    arriving: readonly InboundAttachment[],
  ): Promise<Attachment[]> {
    const stored: Attachment[] = [];

    for (const each of arriving) {
      try {
        if (each.size !== null) {
          Attachment.assertSize(each.size);
        }

        const id = this.ids.generate();
        const bytes = await each.fetch();
        const file = Attachment.of({
          id,
          name: each.name,
          contentType: each.contentType,
          size: bytes.byteLength,
        });

        await this.files.save(workspaceId, file, bytes);
        stored.push(file);
      } catch (error) {
        this.logger.warn(
          {
            workspaceId: workspaceId.value,
            file: each.name,
            reason: error instanceof Error ? error.message : String(error),
          },
          'Left behind a file that came with a word',
        );
      }
    }

    return stored;
  }

  private async reactTo(
    workspaceId: WorkspaceId,
    teamId: TeamId | null,
    happened: ReceivedHappening,
    attachments: readonly Attachment[],
    to: AgentId | null,
  ): Promise<readonly Reply[]> {
    if (ChannelChats.asks(happened)) {
      const asked = await this.channels.commented(
        workspaceId,
        happened,
        attachments,
        to,
      );

      if (asked.taken) {
        return inChannel(asked.answers);
      }
    }

    if (happened.opens?.review) {
      const reply = await this.reviewRequested(
        workspaceId,
        teamId,
        happened,
        happened.opens.review,
        attachments,
      );

      return reply ? [reply] : [];
    }

    await this.lockReviewsClosedBy(workspaceId, happened);

    const task = await correlatedTask(
      this.tasks,
      workspaceId,
      happened.correlationKeys,
    );

    if (task && !to && ChannelChats.reaches(happened)) {
      const answer = await this.mentionedOn(task, happened, attachments);

      return inChannel(answer ? [answer] : []);
    }

    if (task && !(to && ChannelChats.reaches(happened))) {
      await this.receivedBy(task, happened, attachments);

      return [];
    }

    if (ChannelChats.reaches(happened)) {
      return inChannel(
        await this.channels.reached(
          workspaceId,
          teamId,
          happened,
          attachments,
          to,
        ),
      );
    }

    if (happened.continuesChat) {
      const reply = await this.channels.replied(
        workspaceId,
        teamId,
        happened,
        attachments,
        to,
      );

      if (reply.taken) {
        return inChannel(reply.answers);
      }
    }

    await this.opened(workspaceId, teamId, happened, attachments);

    return [];
  }

  private async receivedBy(
    task: Task,
    happened: ReceivedHappening,
    attachments: readonly Attachment[],
  ): Promise<void> {
    const line = await this.lines.findByStation(task.stationId);

    if (!line) {
      this.skipped('station-has-no-line', happened, {
        workspaceId: task.workspaceId.value,
        taskId: task.id.value,
      });
      return;
    }

    if (happened.anchor && task.isEchoOfAgent(happened.anchor.body)) {
      this.skipped('said-by-an-agent', happened, {
        workspaceId: task.workspaceId.value,
        teamId: line.teamId.value,
        taskId: task.id.value,
      });

      return;
    }

    const tagged = await this.taggedOn(task, line, happened, attachments);

    if (tagged) {
      await this.tasks.save(tagged);

      return;
    }

    await this.reacted(
      ReactionFor.happened({
        task,
        line,
        payload: happened.payload,
        anchor: anchorOf(happened, attachments),
      }),
      task,
      line,
      happened,
      attachments,
    );
  }

  // Somebody on the team says it to a named agent, not to the line. Null when they do not.
  private async taggedOn(
    task: Task,
    line: LineMap,
    happened: ReceivedHappening,
    attachments: readonly Attachment[],
  ): Promise<Task | null> {
    const { anchor, authorEmail, payload } = happened;

    if (!payload.answers || !anchor || !nonEmpty(authorEmail)) {
      return null;
    }

    const author = await this.members.byEmail(task.workspaceId, authorEmail);
    const members = author ? await this.teams.membersOf(line.teamId) : null;

    if (!author || !members?.includes(author)) {
      return null;
    }

    return this.tags.tagged(
      task,
      line,
      {
        line,
        body: TaskNoteBody.fromInput(anchor.body, attachments),
        at: this.clock.now(),
        voice: Voice.person(author),
        attachments,
      },
      await this.teams.viewerOn(line.teamId, author),
    );
  }

  private async reacted(
    outcome: Outcome,
    task: Task,
    line: LineMap,
    happened: ReceivedHappening,
    attachments: readonly Attachment[],
  ): Promise<void> {
    const updated = await this.applied(
      outcome,
      task,
      line,
      attachments,
      happened,
    );

    if (!updated) {
      this.skipped('no-rule-matched', happened, {
        workspaceId: task.workspaceId.value,
        teamId: line.teamId.value,
        taskId: task.id.value,
      });
      return;
    }

    await this.tasks.save(await handedToRun(this.dispatch, updated, line));
  }

  private async mentionedOn(
    task: Task,
    happened: ReceivedHappening,
    attachments: readonly Attachment[],
  ): Promise<ChannelAnswer | null> {
    const line = await this.lines.findByStation(task.stationId);

    if (!line || !task.reopensOnMention) {
      await this.receivedBy(task, { ...happened, anchor: null }, attachments);

      return null;
    }

    const answered = (
      event: ChannelAnswer['event'],
      body = '',
    ): ChannelAnswer => ({
      workspaceId: task.workspaceId,
      teamId: line.teamId,
      happened,
      marks: happened.chat?.marks ?? [],
      event,
      body,
      agent: null,
    });

    const email = happened.chat?.email;
    const speaker = nonEmpty(email)
      ? await this.members.byEmail(task.workspaceId, email)
      : null;
    const anchor = anchorOf(happened, attachments);
    const to = task.reopensAt(line, happened.payload.happening);
    const ranks = (await this.placements.placementsAt(to)).map(
      (each) => each.rank,
    );
    const reopening = reopenedOrRefused(() =>
      task.reopen(
        line,
        happened.payload.happening,
        Placement.entering('reacted', ranks),
        {
          line,
          body: TaskNoteBody.receivedHappening(
            happened.payload.summary,
            anchor,
          ),
          at: this.clock.now(),
          voice: speaker
            ? Voice.person(speaker)
            : Voice.fromHappening(happened.payload.happening),
          anchor,
          attachments,
        },
      ),
    );

    if (reopening.refused !== null) {
      return answered('chat.refused', reopening.refused);
    }

    const reopened = reopening.task;

    await this.tasks.save(await handedToRun(this.dispatch, reopened, line));

    return answered('chat.acknowledged');
  }

  private async reviewRequested(
    workspaceId: WorkspaceId,
    teamId: TeamId | null,
    happened: ReceivedHappening,
    request: ReviewRequest,
    attachments: readonly Attachment[],
  ): Promise<Reply | null> {
    if (!happened.opens) {
      this.skipped('opens-nothing', happened, {
        workspaceId: workspaceId.value,
        teamId: teamId?.value,
      });
      return null;
    }

    await this.reviewLocks.lock(workspaceId, request.pullRequest);

    const workspaceLines = await this.lines.ofWorkspace(workspaceId);
    const answer = ReactionFor.reviewRequested({
      lines: teamId ? await this.lines.ofTeam(teamId) : workspaceLines,
      workspaceLines,
      opens: happened.opens,
      request,
      payload: happened.payload,
      requestAnchor: happened.anchor,
      noteAnchor: anchorOf(happened, attachments),
      branchTask: request.branch
        ? await this.findByBranch(workspaceId, request.branch)
        : null,
      pullRequestTask: await this.tasks.owningPullRequest(
        workspaceId,
        request.pullRequest,
      ),
      reviews: await this.tasks.reviewsOf(workspaceId, request.pullRequest),
      at: this.clock.now(),
    });

    if (answer.kind === 'unconnected') {
      this.skipped('repository-not-connected', happened, {
        workspaceId: workspaceId.value,
        teamId: teamId?.value,
        pullRequest: request.pullRequest.value,
      });
    }

    if (answer.kind === 'merged') {
      this.skipped('pull-request-merged', happened, {
        workspaceId: workspaceId.value,
        teamId: teamId?.value,
        pullRequest: request.pullRequest.value,
      });

      const at = pullRequestAt(workspaceId, request.pullRequest);

      return answer.replies && at
        ? { on: 'pull-request', at, body: ChannelReplies.alreadyMerged }
        : null;
    }

    if (answer.kind === 'nothing') {
      this.skipped('no-review-policy-takes-it', happened, {
        workspaceId: workspaceId.value,
        teamId: teamId?.value,
      });
    }

    if (answer.kind === 'reviewsAgain') {
      await this.reacted(
        answer.outcome,
        answer.by,
        answer.line,
        happened,
        attachments,
      );
    }

    if (answer.kind === 'opens') {
      await this.openOn(workspaceId, answer.on, happened, attachments, (task) =>
        task.reviews(
          request.pullRequest,
          { outside: request.outside },
          answer.on.line,
          this.clock.now(),
        ),
      );
    }

    return null;
  }

  private async findByBranch(
    workspaceId: WorkspaceId,
    branch: Branch,
  ): Promise<Task | null> {
    const correlationKeys = CorrelationKeys.of({ branch: branch.value });

    return correlationKeys
      ? correlatedTask(this.tasks, workspaceId, correlationKeys)
      : null;
  }

  private async linesOf(
    workspaceId: WorkspaceId,
    teamId: TeamId | null,
  ): Promise<readonly LineMap[]> {
    return teamId
      ? this.lines.ofTeam(teamId)
      : this.lines.ofWorkspace(workspaceId);
  }

  private async opened(
    workspaceId: WorkspaceId,
    teamId: TeamId | null,
    happened: ReceivedHappening,
    attachments: readonly Attachment[],
  ): Promise<void> {
    if (!happened.opens) {
      this.skipped('no-task-matched', happened, {
        workspaceId: workspaceId.value,
        teamId: teamId?.value,
      });
      return;
    }

    const chosen = ReactionFor.openingOn({
      lines: await this.linesOf(workspaceId, teamId),
      opens: happened.opens,
    });

    if (!chosen) {
      this.skipped('no-line-opens-it', happened, {
        workspaceId: workspaceId.value,
        teamId: teamId?.value,
      });
      return;
    }

    await this.openOn(
      workspaceId,
      chosen,
      happened,
      attachments,
      (task) => task,
    );
  }

  private async openOn(
    workspaceId: WorkspaceId,
    { line, opening }: OpenedOn,
    happened: ReceivedHappening,
    attachments: readonly Attachment[],
    shaped: (task: Task) => Task,
  ): Promise<void> {
    const assignee = await this.assigneeOn(workspaceId, line, happened);
    const now = this.clock.now();

    const added = shaped(
      opening.marks.reduce(
        (task, mark) => task.markedBy(mark, now),
        Task.add({
          line,
          at: opening.at.id,
          title: opening.title,
          description: opening.description,
          attachments,
          receivedFrom: happened.payload.happening,
          rank: Placement.entering(
            'opened',
            (await this.placements.placementsAt(opening.at.id)).map(
              (each) => each.rank,
            ),
          ),
          now,
          newId: () => this.ids.generate(),
        }),
      ),
    );

    const opened = assignee
      ? added.assignedOnOpening(assignee.candidates, assignee.members)
      : added;

    await this.tasks.add(
      await handedToRun(
        this.dispatch,
        await this.lineAgents.lookAfter(opened, line),
        line,
      ),
    );
  }

  private async assigneeOn(
    workspaceId: WorkspaceId,
    line: LineMap,
    happened: ReceivedHappening,
  ): Promise<{
    readonly candidates: OpeningCandidates;
    readonly members: TeamMembers;
  } | null> {
    const named = happened.opens?.assignEmail ?? null;
    const lineDefault = line.defaultAssignee;

    if (!nonEmpty(named) && !nonEmpty(lineDefault)) {
      return null;
    }

    const members = await this.teams.membersOf(line.teamId);
    const person = (email: string | null) =>
      nonEmpty(email) ? this.members.byEmail(workspaceId, email) : null;

    return members
      ? {
          candidates: {
            named: await person(named),
            lineDefault: await person(lineDefault),
          },
          members,
        }
      : null;
  }

  private skipped(
    reason: string,
    happened: ReceivedHappening,
    ids: Record<string, string | undefined>,
  ): void {
    this.logger.info(
      { ...ids, happening: happened.payload.happening.value, reason },
      'Did not act on a happening',
    );
  }

  private async applied(
    reaction: Outcome,
    task: Task,
    line: LineMap,
    attachments: readonly Attachment[],
    happened: ReceivedHappening,
  ): Promise<Task | null> {
    const { authorEmail, payload } = happened;

    if (reaction.kind === 'nothing') {
      return null;
    }

    const author = nonEmpty(authorEmail)
      ? await this.members.byEmail(task.workspaceId, authorEmail)
      : null;
    const destination = movedTo(reaction);

    const members = await this.teams.membersOf(line.teamId);

    return task.reactTo(reaction, {
      at: this.clock.now(),
      voice: Voice.fromHappening(payload.happening, author),
      fromOutside: OutsideText.in({
        payload,
        saysSomething: anchorOf(happened, attachments) !== null,
        author,
      }),
      members: members ?? TeamMembers.of([]),
      actors:
        reaction.kind === 'answers' && author && task.assignee
          ? (await this.teams.viewerOn(line.teamId, author)).actors
          : null,
      attachments,
      ranksAtDestination: destination
        ? (await this.placements.placementsAt(destination)).map(
            (each) => each.rank,
          )
        : [],
    });
  }
}
