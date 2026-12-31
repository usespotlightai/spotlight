import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { DispatchedRunsPort } from '@work/application/ports/dispatched-runs.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type {
  TaskLesson,
  TaskLessonsPort,
} from '@work/application/ports/task-lessons.port';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { Lessons } from '@work/domain/services/lessons';
import { repositoriesForTask } from '@work/domain/services/task-checkouts';
import type { LessonRefusal } from '@work/domain/value-objects/lesson-refusal';
import { TaskNoteReference } from '@work/domain/value-objects/task-note-reference.vo';

const refused = (why: LessonRefusal): TaskLesson => ({ kind: 'refused', why });

export class TaskLessons implements TaskLessonsPort {
  constructor(
    private readonly dispatches: DispatchedRunsPort,
    private readonly chats: ChatRepository,
    private readonly tasks: TaskRepository,
    private readonly lines: LineMapsPort,
  ) {}

  async taughtTo(runId: RunId, reference: string): Promise<TaskLesson | null> {
    const chat = await this.chatOf(runId);
    const agent = chat?.scope.agent;

    if (!chat || !agent) {
      return refused('not-in-an-agents-chat');
    }

    const refusal = Lessons.refusalIn(chat, runId);

    if (refusal) {
      return refused(refusal);
    }

    const named = TaskNoteReference.parsed(reference);
    const task = named && (await this.tasks.find(named.task));
    const line = task && (await this.lines.findByStation(task.stationId));
    const note = named?.note.noteIn(task?.notes ?? []);

    if (!task || !line || !note || !chat.isOf(line.teamId)) {
      return null;
    }

    if (!Lessons.teaches(task, note.position, agent)) {
      return refused(
        task.followerOnlyAnswers ? 'task-from-outside' : 'teaches-nothing',
      );
    }

    const station =
      line.stationAt(note.stationId) ?? line.stationAt(task.stationId);

    return (
      station && {
        kind: 'taught',
        taskId: task.id,
        workspaceId: task.workspaceId,
        note: note.position.value,
        at: {
          teamId: line.teamId,
          lineId: line.id.value,
          lineName: line.name.value,
          stationId: station.id.value,
          stationName: station.name.value,
          repositories: repositoriesForTask(task, line),
        },
      }
    );
  }

  private async chatOf(runId: RunId): Promise<Chat | null> {
    const dispatched = await this.dispatches.of(runId);

    return dispatched?.for.kind === 'chat'
      ? this.chats.find(dispatched.for.chatId)
      : null;
  }
}
