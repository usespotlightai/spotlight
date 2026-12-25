// A runner of the platform pool of a workspace, after it ended.
export interface EndedPlatformRunnerDto {
  readonly runnerId: string;
  readonly workspaceId: string;
  readonly startedAt: string;
  readonly claimedAt: string | null;
  readonly endedAt: string;
}
