interface Listed {
  readonly files: readonly string[];
  readonly adds: boolean;
  readonly complete: boolean;
}

/** The files an open pull request changes once a push has landed, as far as the runner could read them. */
export class FilesOfPush {
  /** Nobody listed them, so any file may be among them. */
  static readonly UNKNOWN = new FilesOfPush([], false, false);

  private constructor(
    readonly files: readonly string[],
    private readonly adds: boolean,
    readonly complete: boolean,
  ) {}

  static listed({ files, adds, complete }: Listed): FilesOfPush {
    return new FilesOfPush([...files], adds, complete);
  }

  /** Whether the hooks hear of the push: it adds a file to the pull request, or may add one that nobody read. */
  get asksHooks(): boolean {
    return this.adds || !this.complete;
  }
}
