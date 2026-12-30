import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { tagIn, tagKeyOf } from '@work/application/services/tag-key';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { describe, expect, it } from 'vitest';

const [TASK, NOTE] = [TaskId.of('task_1'), NotePosition.of(12)];

describe('the key of a tag', () => {
  it('names the task, the note and the agent', () => {
    const key = tagKeyOf(TASK, NOTE, AgentId.of('agent_1'));

    expect(key).toBe('task-tagged:task_1:12:agent_1');
    expect(tagIn(key)).toEqual({ task: TASK, note: NOTE, agent: 'agent_1' });
  });

  it.each([undefined, 'task-asked:task_1:0:2', 'task-tagged:task_1:1'])(
    'finds none in %s',
    (key) => {
      expect(tagIn(key)).toBeNull();
    },
  );
});
