import { type GroupCounts } from '@insights/domain/services/change-verdict';
import { type ConfigMarker } from '@insights/domain/services/daily-output';

export interface ChangeCounts {
  readonly marker: ConfigMarker;
  readonly before: GroupCounts;
  readonly after: GroupCounts;
}
