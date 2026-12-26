/** The workspace gives Spotlight no access to GitHub, so nothing of it can be read until someone there connects it again. */
export class NoRepositoryAccessError extends Error {
  constructor(readonly cause: unknown) {
    super('The workspace gives Spotlight no access to GitHub');
    this.name = 'NoRepositoryAccessError';
  }
}
