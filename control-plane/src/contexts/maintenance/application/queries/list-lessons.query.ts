export class ListLessonsQuery {
  constructor(
    readonly teamId: string,
    readonly viewerId: string,
    // Narrow to one line or one station of the team; null for all.
    readonly lineId: string | null,
    readonly stationId: string | null,
  ) {}
}
