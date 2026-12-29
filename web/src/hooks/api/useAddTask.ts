import type { UseMutationResult } from '@tanstack/react-query';

import { useTaskWrite } from '@/hooks/api/useTaskWrite';
import { useMe } from '@/hooks/useMe';
import type { LineResponseDto } from '@/lib/api';
import type { NewTask } from '@/lib/task';
import { draftedTask } from '@/lib/task-writes';
import type { WriteResult } from '@/lib/write-queue';

type AddTaskInput = {
  teamId: string;
  line: LineResponseDto;
  stationId: string;
  task: NewTask;
};

export function useAddTask(): UseMutationResult<
  WriteResult,
  Error,
  AddTaskInput
> {
  const me = useMe();

  return useTaskWrite(
    ({ teamId, line, stationId, task }: AddTaskInput) => {
      const id = crypto.randomUUID();

      return {
        kind: 'add',
        teamId,
        taskId: id,
        lineId: line.id,
        task: draftedTask({
          id,
          line,
          stationId,
          task,
          by: me,
          now: new Date(),
        }),
        attachments: task.attachments.map((each) => each.id),
      };
    },
    { meta: { quiet: true } },
  );
}
