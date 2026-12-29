export class ReadInboxChangesQuery {
  constructor(
    readonly slug: string,
    readonly viewerId: string,
    readonly since: string | null,
  ) {}
}
