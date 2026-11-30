// The harness accounts of a workspace that are paused until their usage limit resets.
export class ListUsageLimitsQuery {
  constructor(
    readonly slug: string,
    readonly viewerId: string,
  ) {}
}
