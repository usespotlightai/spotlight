export const forwardCommand = (taskId: string, port: number): string =>
  `spotlight forward ${taskId} ${port}`;
