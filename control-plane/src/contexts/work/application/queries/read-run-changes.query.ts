export class ReadRunChangesQuery {
  constructor(
    readonly teamId: string,
    readonly viewerId: string,
    readonly since: string | null,
  ) {}
}
