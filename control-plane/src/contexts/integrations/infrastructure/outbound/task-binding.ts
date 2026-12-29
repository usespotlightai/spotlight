import type { TaskView } from '@integrations/application/ports/tasks-for-hooks.port';

interface TaskBinding {
  title: string;
  url: string | null;
  pullRequests: readonly string[];
  line: string;
  station: string;
  stationKey: string;
  marks: Readonly<Record<string, string>>;
}

// What an expression reads where there is no task.
export const NO_TASK: TaskBinding = {
  title: '',
  url: null,
  pullRequests: [],
  line: '',
  station: '',
  stationKey: '',
  marks: {},
};

export const taskBinding = (task: TaskView): TaskBinding => ({
  title: task.title,
  url: task.url,
  pullRequests: task.pullRequests.map((each) => each.value),
  line: task.line.value,
  station: task.station.value,
  stationKey: task.stationKey.value,
  marks: task.marks,
});
