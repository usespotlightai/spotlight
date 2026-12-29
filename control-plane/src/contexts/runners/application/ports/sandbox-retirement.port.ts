export const SANDBOX_RETIREMENT = Symbol('SANDBOX_RETIREMENT');

export interface SandboxRetirementPort {
  retire(workspaceId: string, key: string): Promise<void>;

  // The work goes on, so its open sandbox no longer closes when its run and its editors let go. One that drains or is gone stays so.
  keepOpen(workspaceId: string, key: string): Promise<void>;

  // Drains the open sandbox of the key now, also when a run or an editor holds it, so it takes no next run of the key. It only writes the sandbox, so it can go in the transaction of the caller.
  replace(workspaceId: string, key: string): Promise<void>;
}
