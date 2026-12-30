import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskNote } from '@work/domain/entities/task-note.entity';
import type { FirstResponder } from '@work/domain/value-objects/first-responder.vo';

/** When a wake-up was over. Null when there was none. */
export type Closing = Date | 'open' | null;

/** An agent has the question of a task before people do. */
export interface AgentTurn {
  readonly ask: TaskNote;
  readonly responder: FirstResponder;
  readonly since: Date;
  // Whether the question was put to it, which wakes it. Not when it took the question from another agent.
  readonly isAskedFor: boolean;
  // Whether its turn began as it took this question over, from people or from another agent. That run can still answer it.
  // Other words of it on the task take nothing over.
  readonly isTakenOver: boolean;
}

const isBy = (note: TaskNote, agent: AgentId): boolean =>
  note.voice.agent?.id.equals(agent) ?? false;

// What agents said on the task after it asked.
const saidOn = (
  notes: readonly TaskNote[],
  ask: TaskNote,
): readonly TaskNote[] =>
  notes.filter(
    (note) =>
      note.voice.agent !== null && !note.position.isAtOrBefore(ask.position),
  );

// When it took the question over from another agent, by the words that it said then. Null when it never did.
const tookOverAt = (
  onIt: readonly TaskNote[],
  { agent, askedAt }: FirstResponder,
  wentToOther: boolean,
): Date | null => {
  const said = onIt.filter((note) => note.at >= askedAt);
  const other = said.map((note) => isBy(note, agent.id)).lastIndexOf(false);

  return other === -1 && !wentToOther ? null : (said[other + 1]?.at ?? null);
};

// Whether the time that the agent has began with a question to it: when the task asked, or when it took the task over with a
// question that was put to it anew. Else it goes on with the time of another agent.
const wasAskedThen = (
  onIt: readonly TaskNote[],
  ask: TaskNote,
  { agent, askedAt }: FirstResponder,
): boolean =>
  +askedAt === +ask.at
    ? // Unknown for a question from before Spotlight noted it.
      (ask.askedFirst?.is(agent.id) ?? true)
    : onIt.some((note) => isBy(note, agent.id) && +note.at === +askedAt);

export const AgentTurns = {
  // Null when that agent does not have the question.
  of(
    task: Pick<Task, 'openAsk' | 'firstResponder' | 'notes'>,
    agent: AgentId,
  ): AgentTurn | null {
    const { openAsk: ask, firstResponder: responder } = task;

    if (!ask || !responder?.is(agent)) {
      return null;
    }

    const onIt = saidOn(task.notes, ask);
    const wasAsked = wasAskedThen(onIt, ask, responder);
    const tookOver = tookOverAt(onIt, responder, !wasAsked);

    const isAskedFor = wasAsked && tookOver === null;

    return {
      ask,
      responder,
      since: tookOver ?? responder.askedAt,
      isAskedFor,
      isTakenOver: !isAskedFor || +responder.askedAt !== +ask.at,
    };
  },

  // The wake-up was over before this turn, so its end says nothing about it.
  isOldNews: (turn: AgentTurn, closing: Closing): boolean =>
    closing !== null && closing !== 'open' && closing < turn.since,

  /**
   * Whether nothing works on the question any more, once the wake-up for a tag of the agent on the task is over. A question
   * wakes an agent once, and only when it is put to that agent. One that gets it back, or takes it from another agent,
   * answers in the run of the tag, or not at all.
   */
  isLeftLying(
    turn: AgentTurn,
    wakeUps: {
      readonly tag: Closing;
      // Its first one for this question.
      readonly first: Closing;
      // Its second one, and those for other tags of it on the task.
      readonly others: readonly Closing[];
    },
  ): boolean {
    const { tag, first, others } = wakeUps;

    if (
      AgentTurns.isOldNews(turn, tag) ||
      [first, ...others].includes('open')
    ) {
      return false;
    }

    // With none, somebody is about to ask for one. One that was over in this turn has an end of its own, which decides.
    return !turn.isAskedFor || AgentTurns.isOldNews(turn, first);
  },
};
