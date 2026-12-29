export interface RoutineCalendar {
  /** Always later than the moment it is asked for. Refuses a time zone it does not know, also an empty one. */
  nextAfter(cron: string, timezone: string, from: Date): Date;
}
