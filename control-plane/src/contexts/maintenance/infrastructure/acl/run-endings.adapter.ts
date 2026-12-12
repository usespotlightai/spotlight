import type {
  RunEndingsPort,
  RunStop,
} from '@insights/application/ports/run-endings.port';
import { stopOutsideOf } from '@maintenance/domain/services/outside-cause';

// Insights asks maintenance's rule which stops never count against their station.
export class RunEndings implements RunEndingsPort {
  outsideCauseOf(
    stop: RunStop | null,
  ): ReturnType<RunEndingsPort['outsideCauseOf']> {
    return stopOutsideOf(stop);
  }
}
