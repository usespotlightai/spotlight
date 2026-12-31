import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { InvalidTaskNoteError } from '@work/domain/exceptions/invalid-task-note.error';
import type { Anchor } from '@work/domain/value-objects/anchor.vo';
import type { ApprovalDecision } from '@work/domain/value-objects/approval.vo';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import type { HandoverOption } from '@work/domain/value-objects/handover-option.vo';
import type { RequestedChange } from '@work/domain/value-objects/requested-change';
import type { TaskTitle } from '@work/domain/value-objects/task-title.vo';

const resumeWord = (
  option: HandoverOption,
  here: StationName,
): string | null => {
  if (option.kind === 'done') {
    return `  - \`"${option.word}"\`: the task is finished. Use it only when they say the task is finished.`;
  }

  if (!option.station) {
    return null;
  }

  return option.station.name.equals(here)
    ? `  - \`"${option.word}"\`: ${here.value} continues the work.`
    : `  - \`"${option.word}"\`: the task moves on to ${option.station.name.value}.`;
};

const driverRules = (
  here: StationName,
  options: readonly HandoverOption[],
): string =>
  [
    '- Do what they ask in each message, and nothing more.',
    '- Commit your changes at the end of each turn, with a short message that says what changed.',
    '- Do not push or open a pull request unless they ask for it.',
    '- When a turn is done, say in a few sentences what you changed, then stop and wait for the next message.',
    '- When a message says that the line can carry on, do the rest of what it asks. Then give the task back to the line with `spotlight handover --next "…" --note "…"`. `--next` says where the task goes:',
    ...options.flatMap((each) => resumeWord(each, here) ?? []),
    '  `--note` tells the line what changed in these turns, and why.',
    '- In all other cases, do not run `spotlight handover`.',
  ].join('\n');

export const drivenByAPerson = (
  here: StationName,
  options: readonly HandoverOption[],
): string =>
  [
    '## People drive this session',
    'A person put the task on hold. The line waits. People on the team now send the messages. Each message is one turn.',
    driverRules(here, options),
  ].join('\n\n');

export const DECISION_WORDS: Readonly<Record<ApprovalDecision, string>> = {
  approved: 'Approved.',
  dismissed: 'Dismissed.',
};

const shortNameOf = (url: PullRequestUrl): string =>
  url.repository && url.number !== null
    ? `${url.repository.name}#${url.number}`
    : url.value;

export class TaskNoteBody {
  private static readonly TURNS_ARE_OVER =
    "The rules for people's turns no longer apply.";

  private constructor(readonly value: string) {}

  static of(raw: string): TaskNoteBody {
    const trimmed = raw.trim();

    if (trimmed.length === 0) {
      throw new InvalidTaskNoteError('must not be empty');
    }

    return new TaskNoteBody(trimmed);
  }

  static receivedHappening(
    summary: string,
    anchor: Anchor | null,
  ): TaskNoteBody {
    const anchored = [anchor?.place, anchor?.body].filter(Boolean).join('\n');

    return TaskNoteBody.of(anchored || summary);
  }

  /** What answers a run's question for a happening whose message has text from outside: that text is the note before it. */
  static wokenByHappening(): TaskNoteBody {
    return TaskNoteBody.of(
      'A happening arrived while the run waited; its text is in the note before this one.',
    );
  }

  static closedUnmerged(account: TaskNoteBody): TaskNoteBody {
    return TaskNoteBody.of(
      `${account.value}\n\nThe line does not move the task for this. To continue, reopen the pull request, send the task back to a station, or complete the task.`,
    );
  }

  static closedUnmergedBesideMerged(
    closed: PullRequestUrl,
    at: StationName,
  ): TaskNoteBody {
    return TaskNoteBody.of(
      `Pull request ${shortNameOf(closed)} was closed without being merged. Another pull request of this task was merged. The task stays at ${at.value}. To continue, reopen the pull request, send the task to a station, or complete the task if the rest is not needed.`,
    );
  }

  static closeOf(close: {
    readonly url: PullRequestUrl;
    readonly merged: boolean;
  }): TaskNoteBody {
    return TaskNoteBody.of(
      `Pull request ${shortNameOf(close.url)} was ${close.merged ? 'merged' : 'closed without being merged'}.`,
    );
  }

  static closedBesideOpenPullRequest(closed: PullRequestUrl): TaskNoteBody {
    return TaskNoteBody.of(
      `Pull request ${shortNameOf(closed)} was closed without being merged. The task has another open pull request, so it stays here.`,
    );
  }

  static closedByBotInRun(): TaskNoteBody {
    return TaskNoteBody.of(
      'A pull request of this task closed without merging while a run was in progress. The task was not completed for this. What the run hands over decides what happens next.',
    );
  }

  static closedUnmergedAndMoved(
    to: StationName,
    account: TaskNoteBody,
  ): TaskNoteBody {
    return TaskNoteBody.of(
      `${account.value}\n\nThe line moved the task to ${to.value} for this. To continue, reopen the pull request, move the task to a station, or complete the task.`,
    );
  }

  static movedByHappening(
    to: StationName,
    summary: string,
    anchor: Anchor | null,
  ): TaskNoteBody {
    const moved = `Moved to ${to.value}.`;

    return TaskNoteBody.of(
      anchor
        ? `${moved}\n\n${TaskNoteBody.receivedHappening(summary, anchor).value}`
        : `${moved} ${summary.trim()}`,
    );
  }

  static branchPullRequest(pullRequest: PullRequestUrl): TaskNoteBody {
    return TaskNoteBody.of(
      `Pull request ${pullRequest.value} is open from the branch of this task. It is now the pull request of the task.`,
    );
  }

  /** Spotlight stopped trying to open the pull request GitHub's API limit held, so a person knows none is coming. */
  static heldPullRequestNotOpened(
    repository: Repository,
    reason: string,
  ): TaskNoteBody {
    return TaskNoteBody.of(
      `Spotlight did not open the held pull request in ${repository.value}: ${reason.trim().replace(/\.$/, '')}.`,
    );
  }

  static heldMove(to: StationName, account: TaskNoteBody): TaskNoteBody {
    return TaskNoteBody.of(
      `The task has another open pull request, so it does not move to ${to.value} yet. When the last one merges or closes, the line decides.\n\n${account.value}`,
    );
  }

  static movedWhenPullRequestsClosed(to: StationName): TaskNoteBody {
    return TaskNoteBody.of(
      `Moved to ${to.value} when the last pull request of the task closed.`,
    );
  }

  static notMovedAsBlocked(
    to: StationName,
    anchor: Anchor | null,
  ): TaskNoteBody {
    const stays = `Not moved to ${to.value}: the task is blocked.`;

    return TaskNoteBody.of(
      anchor
        ? `${stays}\n\n${TaskNoteBody.receivedHappening('', anchor).value}`
        : stays,
    );
  }

  static deferredMove(
    to: StationName,
    account: TaskNoteBody,
    lapsesWithOpenPullRequest = false,
  ): TaskNoteBody {
    const moves = lapsesWithOpenPullRequest
      ? `If the run does not pass the task on and the task has no open pull request when the run ends, the task moves to ${to.value}.`
      : `If the run does not pass the task on, the task moves to ${to.value} when the run ends.`;

    return TaskNoteBody.of(
      `This arrived while a run was in progress on the task. ${moves}\n\n${account.value}`,
    );
  }

  static movedAsDeferred(
    to: StationName,
    account: TaskNoteBody | null,
  ): TaskNoteBody {
    const moved = `Moved to ${to.value} when the run ended. An event arrived while the run was in progress.`;

    return TaskNoteBody.of(account ? `${moved}\n\n${account.value}` : moved);
  }

  /** What a person decided, before the words they gave with it: "Dismissed. It is still late." */
  static decided(
    decision: ApprovalDecision,
    words: TaskNoteBody,
  ): TaskNoteBody {
    const said = DECISION_WORDS[decision];

    return words.value.startsWith(said)
      ? words
      : TaskNoteBody.of(`${said}\n\n${words.value}`);
  }

  /** The line has to know that no person said it, for when a person says something else. */
  static answeredByAgent(name: string, words: TaskNoteBody): TaskNoteBody {
    return TaskNoteBody.of(
      `${name}, an agent of the team, answered this. If a person says something else, follow the person.\n\n${words.value}`,
    );
  }

  static corrects(name: string, words: TaskNoteBody): TaskNoteBody {
    return TaskNoteBody.of(
      `A person corrected the answer of ${name}. Where the two differ, follow the person.\n\n${words.value}`,
    );
  }

  static fromInput(
    raw: string,
    attachments: readonly Attachment[] = [],
  ): TaskNoteBody {
    const names = attachments.map((each) => each.name).join(', ');

    return TaskNoteBody.of(raw.trim() || (names ? `Attached ${names}.` : ''));
  }

  static fromHook(hook: string, text: string): TaskNoteBody {
    return TaskNoteBody.of(
      `From the hook ${hook}:\n\n${TaskNoteBody.of(text).value}`,
    );
  }

  static putOnHold(
    at: StationName,
    options: readonly HandoverOption[],
  ): TaskNoteBody {
    return TaskNoteBody.of(
      `A person put the task on hold at ${at.value}. The line waits. From now on people on the team drive this session, turn by turn.\n${driverRules(at, options)}`,
    );
  }

  static heldForChat(at: StationName): TaskNoteBody {
    return TaskNoteBody.of(
      `An agent chat works on this task at ${at.value} and opens its pull request. The line waits while the chat works on it. Events about the pull request go to the chat. When the person hands the task to the line, the line resumes here.`,
    );
  }

  static leftChat(at: {
    name: StationName;
    isCompleted: boolean;
    isBacklog: boolean;
  }): TaskNoteBody {
    const moved = at.isCompleted
      ? `The person moved the task to ${at.name.value}, so the task is done.`
      : at.isBacklog
        ? `The person moved the task to ${at.name.value}. It waits there until someone starts it.`
        : `The person handed the task to the line. It is at ${at.name.value}, and the line works on it from now on.`;

    return TaskNoteBody.withoutTheChat(moved);
  }

  static releasedFromChat(at: {
    name: StationName;
    isCompleted: boolean;
  }): TaskNoteBody {
    return TaskNoteBody.withoutTheChat(
      at.isCompleted
        ? `The hold ended, and the task moved to ${at.name.value}, so the task is done.`
        : `The hold ended. The task is at ${at.name.value}, and the line works on it from now on.`,
    );
  }

  private static withoutTheChat(moved: string): TaskNoteBody {
    return TaskNoteBody.of(
      `${moved} Do not push to its branch again. When the person asks for more changes, make them on a new branch.`,
    );
  }

  static released(resumed: TaskNoteBody): TaskNoteBody {
    return TaskNoteBody.of(`The hold ended. ${resumed.value}`);
  }

  static movesOnResume(
    to: StationName,
    account: TaskNoteBody,
    lapsesWithOpenPullRequest = false,
  ): TaskNoteBody {
    const resumes = lapsesWithOpenPullRequest
      ? 'when the line resumes if it has no open pull request then'
      : 'when the line resumes';

    return TaskNoteBody.of(
      `This arrived while the task was on hold. The task moves to ${to.value} ${resumes}, unless a later event asks for another move.\n\n${account.value}`,
    );
  }

  static movesAfterHold(
    to: StationName,
    lapsesWithOpenPullRequest = false,
  ): TaskNoteBody {
    const moves = lapsesWithOpenPullRequest
      ? `If the next run does not pass the task on and the task has no open pull request when that run ends, the task moves to ${to.value}.`
      : `If the next run does not pass the task on, the task moves to ${to.value} when that run ends.`;

    return TaskNoteBody.of(
      `An event arrived while the task was on hold, and it asks to move the task to ${to.value}. ${moves}`,
    );
  }

  static resumed(input: {
    at: StationName;
    into: { name: StationName; completed: boolean } | null;
    held: StationName | null;
    changes: readonly { path: string; from: string; to: string }[];
    summary: string | null;
  }): TaskNoteBody {
    const changed = input.changes.filter((each) => each.from !== each.to);

    return TaskNoteBody.of(
      [
        `The line resumed at ${input.at.value}. ${TaskNoteBody.resumedInto(input.into)}`,
        TaskNoteBody.heldMoveOnResume(input.into, input.held),
        nonEmpty(input.summary)
          ? `About the changes:\n\n${input.summary}`
          : null,
        changed.length > 0
          ? [
              "The changes from the person's turns are committed in the workspace. Read them with:",
              changed
                .map(
                  (each) =>
                    `- \`git -C ${each.path} diff ${each.from}..${each.to}\``,
                )
                .join('\n'),
            ].join('\n\n')
          : "Read the changes from the person's turns with `git diff` and `git log` in the workspace.",
        'Keep these changes unless the station instructions require otherwise.',
      ]
        .filter(Boolean)
        .join('\n\n'),
    );
  }

  private static resumedInto(
    into: { name: StationName; completed: boolean } | null,
  ): string {
    if (!into) {
      return `It stays here. ${TaskNoteBody.TURNS_ARE_OVER} Go on with the work of this station as your first instructions said, and hand over when you are done.`;
    }

    return into.completed
      ? 'The task is finished.'
      : `It moved on to ${into.name.value}. ${TaskNoteBody.TURNS_ARE_OVER} Work as your station instructions say, and hand over when you are done.`;
  }

  private static heldMoveOnResume(
    into: { name: StationName } | null,
    held: StationName | null,
  ): string | null {
    if (!into || !held) {
      return null;
    }

    return held.equals(into.name)
      ? 'An event asked for this move while the task was on hold.'
      : `An event asked to move the task to ${held.value} while the task was on hold. That move did not happen, because the person chose where the task goes.`;
  }

  static movedTo(
    station: StationName,
    reason: string | null = null,
  ): TaskNoteBody {
    const moved = `Moved to ${station.value}.`;
    const why = reason?.trim();

    return TaskNoteBody.of(
      nonEmpty(why)
        ? `${moved} The person who moved it gave this reason:\n\n${why}`
        : moved,
    );
  }

  // For whom an agent changes the task.
  static askedOf(
    asker: string,
    agent: string,
    change: RequestedChange,
    to: StationName,
  ): TaskNoteBody {
    const asked: Record<RequestedChange, string> = {
      stop: 'stop the run',
      hold: 'put this task on hold',
      resume: 'let the line go on',
      move: `move this task to ${to.value}`,
      close: 'close this task',
    };

    return TaskNoteBody.of(`${asker} asked ${agent} to ${asked[change]}.`);
  }

  static startedOver(station: StationName): TaskNoteBody {
    return TaskNoteBody.of(
      `Started over at ${station.value} with the line’s current configuration. The files are kept, but not the conversation, installed tools or running processes.`,
    );
  }

  static blockedBy(count: number): TaskNoteBody {
    if (count === 0) {
      return TaskNoteBody.of('No longer blocked by other tasks.');
    }

    return TaskNoteBody.of(
      `Blocked by ${count === 1 ? '1 task' : `${count} tasks`}. It waits in Backlog and starts when ${count === 1 ? 'it is' : 'they are'} completed.`,
    );
  }

  static unblocked(to: StationName): TaskNoteBody {
    return TaskNoteBody.of(
      `Moved to ${to.value}. Every task it waited for is completed.`,
    );
  }

  static blockerDeleted(): TaskNoteBody {
    return TaskNoteBody.of(
      'A task it waited for was deleted. It still waits for the others.',
    );
  }

  static lastBlockerDeleted(title: TaskTitle | null): TaskNoteBody {
    const deleted = title
      ? `Its blocker “${title.value}” was deleted.`
      : 'A task it waited for was deleted.';

    return TaskNoteBody.of(`${deleted} Start it, or complete it.`);
  }

  static connected(providedBy: string): TaskNoteBody {
    return TaskNoteBody.of(`Connected ${providedBy}.`);
  }

  equals(other: TaskNoteBody): boolean {
    return this.value === other.value;
  }
}
