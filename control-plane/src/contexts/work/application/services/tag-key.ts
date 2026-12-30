import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';

export const TAGGED = 'task-tagged';

// Names the wake-up of an agent for one note that tags it.
export const tagKeyOf = (
  task: TaskId,
  note: NotePosition,
  agent: AgentId,
): string => `${TAGGED}:${task.value}:${note.value}:${agent.value}`;

export const tagIn = (
  key: string | undefined,
): {
  readonly task: TaskId;
  readonly note: NotePosition;
  readonly agent: string;
} | null => {
  const [kind, task, note, agent] = (key ?? '').split(':');

  return kind === TAGGED && task && note && agent
    ? { task: TaskId.of(task), note: NotePosition.of(Number(note)), agent }
    : null;
};
