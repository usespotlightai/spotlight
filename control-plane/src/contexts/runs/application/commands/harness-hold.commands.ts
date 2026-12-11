// A member of the workspace fixed the runner's credential and asks Spotlight to try its held harnesses again (R11-P3-14).
export class RetryHeldHarnessesCommand {
  constructor(
    readonly slug: string,
    readonly viewerId: string,
  ) {}
}
