// A member of the workspace fixed the runner's credential, or moved it to another account, and asks Spotlight to try one held harness again (R11-P3-14, R11-P3-91).
export class RetryHeldHarnessesCommand {
  constructor(
    readonly slug: string,
    readonly viewerId: string,
    readonly harness: string,
  ) {}
}
