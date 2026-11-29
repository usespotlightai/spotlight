export class ListLinePatternsQuery {
  constructor(
    readonly teamId: string,
    readonly lineId: string,
    readonly viewerId: string,
  ) {}
}
