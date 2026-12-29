import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { releasesMoveTo } from '@work/domain/services/deferred-moves';
import type { Anchor } from '@work/domain/value-objects/anchor.vo';
import { closeHappening } from '@work/domain/value-objects/close-happening';
import type { HappeningPayload } from '@work/domain/value-objects/happening-payload';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { Mark } from '@work/domain/value-objects/mark.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import type { OpensWith } from '@work/domain/value-objects/opens-with';
import type { PullRequestClose } from '@work/domain/value-objects/pull-request-close';
import type {
  ReviewRequest,
  ReviewRequestReceived,
} from '@work/domain/value-objects/review-request.vo';
import type { Station } from '@work/domain/value-objects/station.vo';
import { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';

interface OutcomeNote {
  readonly line: LineMap;
  readonly body: TaskNoteBody;
  readonly anchor: Anchor | null;
}

export type Outcome =
  | { readonly kind: 'nothing' }
  // The close named here is done with: it keeps the task, whatever move waited for the last one.
  | (OutcomeNote & {
      readonly kind: 'stays';
      readonly closed: PullRequestClose | null;
    })
  | (OutcomeNote & {
      readonly kind: 'asks';
      readonly closed: PullRequestClose;
    })
  | (OutcomeNote & {
      readonly kind: 'deferredMove';
      readonly to: Station;
      readonly closed: PullRequestClose | null;
      readonly why: string | null;
      readonly happening: Happening | null;
    })
  | (OutcomeNote & {
      readonly kind: 'held';
      readonly to: Station;
      readonly closed: PullRequestClose;
      readonly why: string | null;
      readonly happening: Happening | null;
    })
  | (OutcomeNote & {
      readonly kind: 'answers';
      readonly to: NotePosition;
      // Text from outside that comes with the answer as a note of its own, never as the answer.
      readonly aside: OutcomeNote | null;
    })
  | (OutcomeNote & {
      readonly kind: 'moves';
      readonly to: Station;
      readonly closed: PullRequestClose | null;
      readonly asks: TaskNoteBody | null;
      readonly why: string | null;
      readonly happening: Happening | null;
    });

interface Moved {
  readonly body: TaskNoteBody;
  readonly asks: TaskNoteBody | null;
  readonly why: string | null;
  readonly happening: Happening | null;
}

export interface Opening {
  readonly at: Station;
  readonly title: TaskTitle;
  readonly description: TaskDescription | null;
  readonly marks: readonly Mark[];
}

export interface OpenedOn {
  readonly line: LineMap;
  readonly opening: Opening;
}

export type ReviewAnswer =
  | { readonly kind: 'nothing' }
  | { readonly kind: 'unconnected' }
  | { readonly kind: 'merged'; readonly replies: boolean }
  | {
      readonly kind: 'reviewsAgain';
      readonly by: Task;
      readonly line: LineMap;
      readonly outcome: Outcome;
    }
  | { readonly kind: 'opens'; readonly on: OpenedOn };

const spotlights = (
  request: ReviewRequest,
  branchTask: Task | null,
  pullRequestTask: Task | null,
): boolean =>
  (request.branch?.isSpotlights ?? false) ||
  branchTask !== null ||
  (pullRequestTask !== null && !pullRequestTask.reviewing);

const newestOpenedOf = (tasks: readonly Task[]): Task | null =>
  tasks.reduce<Task | null>(
    (newest, each) =>
      newest === null ||
      each.createdAt.getTime() > newest.createdAt.getTime() ||
      (each.createdAt.getTime() === newest.createdAt.getTime() &&
        each.id.value > newest.id.value)
        ? each
        : newest,
    null,
  );

export const movedTo = (outcome: Outcome): StationId | null =>
  outcome.kind === 'moves' ? outcome.to.id : null;

const closeIn = (payload: HappeningPayload): PullRequestClose | null =>
  payload.closedPullRequest
    ? {
        url: payload.closedPullRequest,
        merged: payload.happening.equals(closeHappening(true)),
        at: payload.closedAt ?? null,
      }
    : null;

export const ReactionFor = {
  happened(input: {
    task: Task;
    line: LineMap;
    payload: HappeningPayload;
    anchor: Anchor | null;
  }): Outcome {
    if (input.line.completed.id.equals(input.task.stationId)) {
      return { kind: 'nothing' };
    }

    const rule = input.line.reactionTo(
      input.payload.happening,
      input.task.stationId,
    );
    const here = input.line.stationAt(input.task.stationId);

    const received = TaskNoteBody.receivedHappening(
      input.payload.summary,
      input.anchor,
    );
    const note = (body = received): OutcomeNote => ({
      line: input.line,
      body,
      anchor: input.anchor,
    });

    const closed = closeIn(input.payload);
    const closedUnmerged =
      closed !== null &&
      input.payload.closedUnmerged === true &&
      input.task.ownsPullRequest(closed.url);

    if (closed && (rule || closedUnmerged)) {
      if (input.task.hasRouted(closed) || input.task.leftBehind(closed)) {
        return { kind: 'stays', closed: null, ...note() };
      }

      const next = input.task.keepsUnsettledPullRequestBeside(closed.url)
        ? null
        : input.task.laterCloseThatDecides(closed, input.line);

      if (
        next &&
        !releasesMoveTo(rule?.to ?? null, {
          line: input.line,
          at: input.task.stationId,
          merged: next.merged,
        })
      ) {
        return next.told
          ? ReactionFor.decidedBy(next, input.task, note(), closed)
          : { kind: 'stays', closed, ...note() };
      }
    }

    if (rule) {
      const destination = input.line.stationAt(rule.to);

      if (!destination) {
        return { kind: 'nothing' };
      }

      // A run can close its own pull request to open a better one. Its hand-over says whether the task is complete, unless a completion already waits for the last pull request to close.
      if (
        closedUnmerged &&
        input.payload.closedByBot === true &&
        destination.isCompleted &&
        input.task.working &&
        !input.task.onHold &&
        !input.task.moveHeldTo?.equals(destination.id)
      ) {
        return {
          kind: 'stays',
          closed: null,
          ...note(TaskNoteBody.closedByBotInRun()),
        };
      }

      if (closed && input.task.keepsUnsettledPullRequestBeside(closed.url)) {
        return destination.id.equals(input.task.stationId)
          ? {
              kind: 'stays',
              closed,
              ...note(
                closedUnmerged
                  ? TaskNoteBody.closedBesideOpenPullRequest(closed.url)
                  : received,
              ),
            }
          : {
              kind: 'held',
              to: destination,
              closed,
              why: input.payload.summary,
              happening: input.payload.happening,
              ...note(TaskNoteBody.heldMove(destination.name, received)),
            };
      }

      if (!destination.id.equals(input.task.stationId)) {
        return ReactionFor.movingTo(input.task, destination, note(), closed, {
          body: TaskNoteBody.movedByHappening(
            destination.name,
            input.payload.summary,
            input.anchor,
          ),
          asks: closedUnmerged
            ? TaskNoteBody.closedUnmergedAndMoved(destination.name, received)
            : null,
          why: input.payload.summary,
          happening: input.payload.happening,
        });
      }
    }

    if (closedUnmerged) {
      return {
        kind: 'asks',
        closed,
        ...note(
          here && input.task.mergedPullRequestBeside(closed.url)
            ? TaskNoteBody.closedUnmergedBesideMerged(closed.url, here.name)
            : TaskNoteBody.closedUnmerged(received),
        ),
      };
    }

    // What answers, or what a rule keeps here, answers the question the run waits on. A tool approval or a connection needs a person, so it only keeps the note.
    const keptFor = rule ? closed : null;
    const pending = input.task.pendingConversation;
    if (here && pending && (input.payload.answers || rule) && input.anchor) {
      if (!input.task.waitsOnAQuestion) {
        return { kind: 'stays', closed: keptFor, ...note() };
      }

      // Text from outside, as a log, never answers for the line: Spotlight's own sentence does, and the text comes as a note.
      return input.payload.answers || input.payload.spotlightAuthored === true
        ? { kind: 'answers', to: pending.from, aside: null, ...note() }
        : {
            kind: 'answers',
            to: pending.from,
            aside: note(),
            line: input.line,
            body: TaskNoteBody.wokenByHappening(),
            anchor: null,
          };
    }

    // A message to a run that works reaches its agent, also where no rule names it, as an alert that ends during triage.
    // A reviewer hears only what its line names: anyone can comment on the pull request it reviews.
    const said = input.payload.answers && input.anchor !== null;
    const stays = rule
      ? said || !input.payload.answers
      : said && input.task.running && !input.task.reviewing;

    return here && stays
      ? { kind: 'stays', closed: keptFor, ...note() }
      : { kind: 'nothing' };
  },

  // The close that came last decides, also where its happening was told before that of an earlier one.
  decidedBy(
    last: PullRequestClose,
    task: Task,
    note: OutcomeNote,
    closed: PullRequestClose,
  ): Outcome {
    const { line, anchor } = note;
    const happening = closeHappening(last.merged);
    const rule = line.reactionTo(happening, task.stationId);
    const destination = rule && line.stationAt(rule.to);
    const account = TaskNoteBody.closeOf(last);

    if (destination && !destination.id.equals(task.stationId)) {
      return ReactionFor.movingTo(
        task,
        destination,
        { ...note, body: account },
        closed,
        {
          body: TaskNoteBody.movedByHappening(
            destination.name,
            account.value,
            anchor,
          ),
          asks: last.merged
            ? null
            : TaskNoteBody.closedUnmergedAndMoved(destination.name, account),
          why: account.value,
          happening,
        },
      );
    }

    const here = line.stationAt(task.stationId);

    return last.merged || !here
      ? { kind: 'stays', closed, ...note }
      : {
          kind: 'asks',
          closed,
          ...note,
          body:
            closed.merged || task.mergedPullRequestBeside(last.url)
              ? TaskNoteBody.closedUnmergedBesideMerged(last.url, here.name)
              : TaskNoteBody.closedUnmerged(account),
        };
  },

  movingTo(
    task: Task,
    to: Station,
    note: OutcomeNote,
    closed: PullRequestClose | null,
    moved: Moved = { body: note.body, asks: null, why: null, happening: null },
  ): Outcome {
    if (task.blocksMoveTo(note.line, to.id)) {
      return {
        kind: 'stays',
        closed,
        ...note,
        body: TaskNoteBody.notMovedAsBlocked(to.name, note.anchor),
      };
    }

    return task.movableByHappeningTo(note.line, to.id)
      ? { kind: 'moves', to, closed, ...note, ...moved }
      : {
          kind: 'deferredMove',
          to,
          closed,
          ...note,
          why: moved.why,
          happening: moved.happening,
        };
  },

  openingOn(input: {
    lines: readonly LineMap[];
    opens: OpensWith;
  }): OpenedOn | null {
    const ordered = [...input.lines].sort((one, other) =>
      one.key.compare(other.key),
    );

    for (const line of ordered) {
      const opening = ReactionFor.opening({ line, opens: input.opens });

      if (opening) {
        return { line, opening };
      }
    }

    return null;
  },

  reviewRequested(input: {
    lines: readonly LineMap[];
    workspaceLines: readonly LineMap[];
    opens: OpensWith;
    request: ReviewRequest;
    payload: HappeningPayload;
    requestAnchor: Anchor | null;
    noteAnchor: Anchor | null;
    branchTask: Task | null;
    pullRequestTask: Task | null;
    reviews: readonly Task[];
    at: Date;
  }): ReviewAnswer {
    const { pullRequest } = input.request;
    const repository = pullRequest.repository;

    if (
      !repository ||
      !input.workspaceLines.some((line) => line.names(repository))
    ) {
      return { kind: 'unconnected' };
    }

    const on = ReactionFor.reviewOn({
      lines: input.lines,
      opens: input.opens,
      request: {
        ...input.request.parts,
        anchor: input.requestAnchor,
        ours: spotlights(
          input.request,
          input.branchTask,
          input.pullRequestTask,
        ),
      },
    });

    if (!on) {
      return { kind: 'nothing' };
    }

    if (input.request.merged) {
      return { kind: 'merged', replies: input.request.askedByAPerson };
    }

    const open = newestOpenedOf(
      input.reviews.filter((each) => each.reviewsOpenOn(on.line, pullRequest)),
    )?.reclaimReviewMark(input.at);

    return open
      ? {
          kind: 'reviewsAgain',
          by: open,
          line: on.line,
          outcome: ReactionFor.reviewAgain({
            task: open,
            line: on.line,
            payload: input.payload,
            anchor: input.noteAnchor,
          }),
        }
      : { kind: 'opens', on };
  },

  reviewAgain(input: {
    task: Task;
    line: LineMap;
    payload: HappeningPayload;
    anchor: Anchor | null;
  }): Outcome {
    const outcome = ReactionFor.happened(input);

    return outcome.kind === 'nothing'
      ? {
          kind: 'stays',
          closed: null,
          line: input.line,
          body: TaskNoteBody.receivedHappening(
            input.payload.summary,
            input.anchor,
          ),
          anchor: input.anchor,
        }
      : outcome;
  },

  reviewOn(input: {
    lines: readonly LineMap[];
    opens: OpensWith;
    request: ReviewRequestReceived;
  }): OpenedOn | null {
    const repository = input.request.pullRequest.repository;
    const named = (line: LineMap): number =>
      repository && line.names(repository) ? 0 : 1;
    const ordered = input.lines
      .filter((line) => line.takesReview(input.request))
      .sort(
        (one, other) => named(one) - named(other) || one.key.compare(other.key),
      );

    for (const line of ordered) {
      const opening = ReactionFor.opening({ line, opens: input.opens });

      if (opening) {
        return { line, opening };
      }
    }

    return null;
  },

  opening(input: { line: LineMap; opens: OpensWith }): Opening | null {
    if (!input.line.role?.equals(input.opens.lineRole)) {
      return null;
    }

    const at = input.opens.station
      ? (input.line.stationKeyed(input.opens.station) ?? input.line.entry)
      : input.line.entry;

    if (!at) {
      return null;
    }

    const first = firstOf(input.opens.marks);

    if (first === undefined) {
      return null;
    }

    return {
      at,
      title: TaskTitle.clamp(input.opens.title || first.value),
      description: nonEmpty(input.opens.description)
        ? TaskDescription.clamp(input.opens.description)
        : null,
      marks: input.opens.marks,
    };
  },
};
