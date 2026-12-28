export interface RoutineCalendar {
  nextAfter(cron: string, timezone: string, from: Date): Date;
}
