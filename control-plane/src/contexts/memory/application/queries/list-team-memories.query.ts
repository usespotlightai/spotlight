export interface MemoryListing {
  readonly line: string | null;
  readonly station: string | null;
  readonly repository: string | null;
  readonly search: string | null;
  readonly asOf: string | null;
}

export class ListTeamMemoriesQuery {
  constructor(
    readonly teamId: string,
    readonly viewerId: string,
    readonly listing: MemoryListing,
  ) {}
}
