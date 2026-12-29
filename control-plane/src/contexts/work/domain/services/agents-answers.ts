import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TaskNote } from '@work/domain/entities/task-note.entity';
import { ConversationAudience } from '@work/domain/services/conversation-audience';
import {
  ANSWERS_A_QUESTION,
  lastAskIn,
} from '@work/domain/services/conversations';
import type { SpotlightQuestion } from '@work/domain/value-objects/spotlight-question';

const IN_A_ROW = 3;

/** Why a person answers a question of a task, and no agent, until a person tags one there. */
export type Withheld =
  | 'stopped'
  | 'failed-again'
  | 'raised-again'
  | 'corrected'
  | 'three-in-a-row';

/** Why an agent cannot answer a task now. */
export type AnswerDenied =
  | 'asks-nothing'
  | 'for-a-person'
  | 'with-people'
  | Withheld;

const INSTEAD =
  'You can still tell people what you found, or answer once somebody tags you there.';

const RAISED_AGAIN: Readonly<Record<SpotlightQuestion, string>> = {
  'no-hand-over': 'The run ended without a hand-over again.',
  'not-followed': 'The hand-over failed again.',
  'no-pull-request': 'The task still has no pull request.',
  'closed-pull-request':
    'A pull request of the task is still closed without merging.',
  'failing-checks': 'The checks failed again.',
  'unread-checks': 'Spotlight could not read the checks this time either.',
};

// Says no more than what is known: the same kind of failure can have another reason.
const againOf = ({ failure, raisedFor }: TaskNote): string => {
  if (raisedFor) {
    return RAISED_AGAIN[raisedFor];
  }

  const hook = failure?.hook ?? null;

  return hook !== null
    ? `The hook ${hook} reported a failure again.`
    : 'The station failed again.';
};

/** What an agent hears that cannot answer a task. */
export const deniedWords = (
  denied: AnswerDenied,
  trouble: TaskNote | null,
): string => {
  switch (denied) {
    case 'asks-nothing':
      return 'It asks nothing now.';
    case 'for-a-person':
      return 'It waits for a person, who must decide it.';
    case 'with-people':
      return `People have the question now, as the 15 minutes for an agent’s answer are over, or an agent left it to them. ${INSTEAD}`;
    case 'stopped':
      return `It waits for a person. A person stopped its run, so only a person can let it go on. ${INSTEAD}`;
    case 'failed-again':
    case 'raised-again':
      return `It waits for a person. ${trouble ? `${againOf(trouble)} ` : ''}${INSTEAD}`;
    case 'corrected':
      return `It waits for a person. A person corrected an agent’s last answer, so a person answers the next question. ${INSTEAD}`;
    case 'three-in-a-row':
      return `It waits for a person. Agents gave the last ${IN_A_ROW} answers, so a person answers this one. ${INSTEAD}`;
  }
};

/** What people read under a question that an agent would get first otherwise. After a stop the question says so itself. */
export const toldPeople = (
  withheld: Withheld,
  trouble: TaskNote | null,
): string | null => {
  switch (withheld) {
    case 'stopped':
      return null;
    case 'failed-again':
    case 'raised-again':
      return trouble && `**${againOf(trouble)}**`;
    case 'corrected':
      return '**A person corrected an agent’s last answer, so a person answers this one.**';
    case 'three-in-a-row':
      return `**Agents gave the last ${IN_A_ROW} answers here, so a person answers this one.**`;
  }
};

const isSameTrouble = (one: TaskNote, other: TaskNote): boolean =>
  one.failure
    ? other.failure?.sameAs(one.failure) === true
    : one.raisedFor !== null && one.raisedFor === other.raisedFor;

// What the question is about, or failed while it waits, was there before somebody last let the work of this conversation go on.
const troubleAgain = (
  conversation: readonly TaskNote[],
  ask: TaskNote,
): TaskNote | null => {
  const at = conversation.findIndex((note) => note.equals(ask));
  const before = conversation.slice(
    0,
    conversation
      .slice(0, at)
      .map(({ kind }) => kind)
      .lastIndexOf(ANSWERS_A_QUESTION) + 1,
  );

  return (
    conversation
      .slice(at)
      .find((note) => before.some((earlier) => isSameTrouble(note, earlier))) ??
    null
  );
};

// Words of a person who writes in another tool count too. A commit or a check that bears their name does not.
const isFromAPerson = ({ voice, anchor }: TaskNote): boolean =>
  voice.isPerson ||
  (voice.kind === 'world' && voice.author !== null && anchor !== null);

// An approval or a connection answers for one call, and says nothing about what agents answered.
const answersAQuestion = (
  { kind }: TaskNote,
  before: () => readonly TaskNote[],
): boolean =>
  kind === ANSWERS_A_QUESTION &&
  ConversationAudience.asksAQuestion(lastAskIn(before()));

// A person answered, wrote to the task, moved it by hand, closed or opened its conversation, or held it. One who tags an agent only asks for one more answer.
const hasLooked = (
  note: TaskNote,
  before: () => readonly TaskNote[],
): boolean =>
  isFromAPerson(note) &&
  (note.kind === ANSWERS_A_QUESTION
    ? answersAQuestion(note, before)
    : note.form !== 'agent-talk');

const isCorrected = (notes: readonly TaskNote[]): boolean => {
  const corrected = notes.map(({ form }) => form).lastIndexOf('correction');

  return (
    corrected !== -1 &&
    !notes.some(
      (note, at) =>
        at > corrected &&
        isFromAPerson(note) &&
        answersAQuestion(note, () => notes.slice(0, at)),
    )
  );
};

const answersInARow = (notes: readonly TaskNote[]): number => {
  const looked = notes
    .map((note, at) => hasLooked(note, () => notes.slice(0, at)))
    .lastIndexOf(true);

  return notes.slice(looked + 1).filter((note) => note.answeredBy !== null)
    .length;
};

export const AgentsAnswers = {
  troubleAgain,

  withheld(task: {
    readonly notes: readonly TaskNote[];
    readonly conversation: readonly TaskNote[];
    readonly ask: TaskNote;
  }): Withheld | null {
    const { notes, conversation, ask } = task;

    if (ask.stoppedAfter) {
      return 'stopped';
    }

    const again = troubleAgain(conversation, ask);

    if (again) {
      return again.failure ? 'failed-again' : 'raised-again';
    }

    if (isCorrected(notes)) {
      return 'corrected';
    }

    return answersInARow(notes) >= IN_A_ROW ? 'three-in-a-row' : null;
  },

  // A person who tags an agent after the question, or after they stopped its run, wants its answer.
  wanted(notes: readonly TaskNote[], ask: TaskNote, agent: AgentId): boolean {
    const since = ask.stoppedAfter ?? ask.position;

    return notes.some(
      (note) =>
        !note.position.isAtOrBefore(since) &&
        note.tagged.some((each) => each.id.equals(agent)),
    );
  },
};
