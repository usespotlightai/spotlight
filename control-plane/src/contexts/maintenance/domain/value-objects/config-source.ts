/** Where the Terraform of a line is: one file in a repository. Spotlight applies the station config of a line only from Terraform. */
export interface ConfigSource {
  readonly repository: string;
  readonly path: string;
}

/** A file that a merged pull request changed. */
export interface ChangedFile {
  readonly repository: string;
  readonly path: string;
}
