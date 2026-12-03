import type { UsageDetectionSchedule } from '@maintenance/domain/aggregates/usage-detection-schedule.aggregate';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

export const USAGE_DETECTION_SCHEDULES = Symbol(
  'MAINTENANCE_USAGE_DETECTION_SCHEDULES',
);

export interface UsageDetectionScheduleRepository {
  ofLine(lineId: LineId): Promise<UsageDetectionSchedule | null>;
  lineIds(): Promise<LineId[]>;
  // Does nothing when the line has one already.
  add(schedule: UsageDetectionSchedule): Promise<void>;
  save(schedule: UsageDetectionSchedule): Promise<void>;
  remove(schedule: UsageDetectionSchedule): Promise<void>;
  nextDue(now: Date): Promise<UsageDetectionSchedule | null>;
}
