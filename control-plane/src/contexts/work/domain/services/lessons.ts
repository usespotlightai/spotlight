import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskNote } from '@work/domain/entities/task-note.entity';
import { ConversationAudience } from '@work/domain/services/conversation-audience';
import {
  ANSWERS_A_QUESTION,
  lastAskIn,
} from '@work/domain/services/conversations';
import type { LessonRefusal } from '@work/domain/value-objects/lesson-refusal';
import type { NotePosition } from '@work/domain/value-objects/note-position.vo';

type LearningChat = Pick<Chat, 'scope' | 'hasWokenFromOutside'>;
type TaughtOn = Pick<Task, 'notes' | 'followerOnlyAnswers'>;

const QUOTED = /^\s*>/;

const saysSomethingItself = ({
  body,
  attachments,
  ownWords,
}: TaskNote): boolean =>
  !body.onlyNames(attachments) &&
  ownWords.split('\n').some((line) => line.trim() !== '' && !QUOTED.test(line));

// The agent had the question, or told people what it knows about it.
const wasWith = (
  ask: TaskNote,
  since: readonly TaskNote[],
  agent: AgentId,
): boolean =>
  ask.askedFirst?.is(agent) === true ||
  since.some(({ voice }) => voice.agent?.id.equals(agent) === true);

const answersWhatItHad = (
  note: TaskNote,
  before: readonly TaskNote[],
  agent: AgentId,
): boolean => {
  const ask = note.kind === ANSWERS_A_QUESTION ? lastAskIn(before) : null;

  return (
    ask !== null &&
    ConversationAudience.asksAQuestion(ask) &&
    wasWith(ask, before.slice(ask.position.next().value), agent)
  );
};

const correctsIt = (
  note: TaskNote,
  before: readonly TaskNote[],
  agent: AgentId,
): boolean =>
  note.form === 'correction' &&
  [...before]
    .reverse()
    .find(({ answeredBy }) => answeredBy !== null)
    ?.answeredBy?.id.equals(agent) === true;

export const Lessons = {
  // Whether a person teaches the agent something in that note: they answer a question that it had, or correct its answer.
  // Words from another tool, quoted words and a decision on an approval teach nothing.
  // Neither does a task that text from outside led to, until a person hands it to an agent.
  teaches(
    { notes, followerOnlyAnswers }: TaughtOn,
    at: NotePosition,
    agent: AgentId,
  ): boolean {
    const note = at.noteIn(notes);
    const before = notes.slice(0, at.value);

    return (
      !followerOnlyAnswers &&
      note !== undefined &&
      note.voice.isPerson &&
      note.tellsInWords &&
      saysSomethingItself(note) &&
      (correctsIt(note, before, agent) || answersWhatItHad(note, before, agent))
    );
  },

  // What people say in a private chat stays there, and the words of a proposal are its agent's own.
  // A chat that text from outside woke can put that text into them, as into a task that it proposes.
  refusalOf({
    scope,
    hasWokenFromOutside,
  }: LearningChat): Exclude<
    LessonRefusal,
    'task-from-outside' | 'teaches-nothing'
  > | null {
    if (scope.agent === null) {
      return 'not-in-an-agents-chat';
    }

    if (scope.isPrivate) {
      return 'in-a-private-chat';
    }

    if (!scope.staysInTeam) {
      return 'with-people-from-outside';
    }

    return hasWokenFromOutside ? 'follows-text-from-outside' : null;
  },

  // A run that looks back may propose a memory too, as a person decides on it.
  refusalIn(
    chat: Chat,
    runId: RunId,
  ): Exclude<LessonRefusal, 'task-from-outside' | 'teaches-nothing'> | null {
    if (!chat.hasCurrentRun(runId)) {
      return 'not-in-an-agents-chat';
    }

    return (
      Lessons.refusalOf(chat) ??
      (chat.followsTextFromOutside ? 'follows-text-from-outside' : null)
    );
  },
};
