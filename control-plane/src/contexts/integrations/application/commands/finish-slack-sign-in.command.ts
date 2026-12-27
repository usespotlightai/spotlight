export class FinishSlackSignInCommand {
  constructor(
    readonly state: string,
    readonly code: string,
    readonly nonce: string,
    readonly viewerId: string,
  ) {}
}
