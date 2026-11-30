// A harness account of a workspace that hit its usage limit: its agent work is paused until the limit resets, and resumes on its own then.
export interface UsageLimitDto {
  readonly harness: string;
  readonly harnessName: string;
  readonly message: string;
  readonly resetsAt: string;
  readonly resetKnown: boolean;
  readonly since: string;
}
