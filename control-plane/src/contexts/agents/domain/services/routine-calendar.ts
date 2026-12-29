export interface RoutineCalendar {
  /** Always later than the moment it is asked for. */
  nextAfter(cron: string, timezone: string, from: Date): Date;
}
