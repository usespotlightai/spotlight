export interface PushedRefDto {
  readonly ref: string;
  readonly from: string;
  readonly to: string;
  // Whether the runner found out itself that the push drops no commit of the branch.
  readonly keepsCommits: boolean;
}

export interface WantedPushFilesDto {
  readonly ref: string;
  // The commit to list the files against.
  readonly base: string;
}

export interface PushFilesDto extends PushedRefDto {
  // Every file the pull request changes after the push, or fewer when the runner could not read them all.
  readonly files: readonly string[];
  // Whether one of them is new in the pull request. Says nothing when they are not complete.
  readonly adds: boolean;
  readonly complete: boolean;
}
