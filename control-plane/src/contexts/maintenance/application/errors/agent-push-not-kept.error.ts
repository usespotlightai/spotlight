export class AgentPushNotKeptError extends Error {
  constructor(taskId: string, head: string) {
    super(
      `Task ${taskId} has not kept its push of ${head} yet, so the review comments wait to pair with it`,
    );
    this.name = 'AgentPushNotKeptError';
  }
}
