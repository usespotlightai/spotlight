export class ReadInviteQuery {
  constructor(
    readonly token: string,
    readonly viewerEmail: string | null,
  ) {}
}
