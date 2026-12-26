import { CorrectionCausedOutside } from '@maintenance/domain/events/correction-caused-outside.event';
import { CorrectionFaultChanged } from '@maintenance/domain/events/correction-fault-changed.event';
import { CorrectionFoundNoFault } from '@maintenance/domain/events/correction-found-no-fault.event';
import { CorrectionRestored } from '@maintenance/domain/events/correction-restored.event';
import { CorrectionRetracted } from '@maintenance/domain/events/correction-retracted.event';
import { PatternChangeJudged } from '@maintenance/domain/events/pattern-change-judged.event';
import { PatternChangeWorse } from '@maintenance/domain/events/pattern-change-worse.event';
import { PatternChecked } from '@maintenance/domain/events/pattern-checked.event';
import { PatternFixJudged } from '@maintenance/domain/events/pattern-fix-judged.event';
import { PatternFixReverted } from '@maintenance/domain/events/pattern-fix-reverted.event';
import { PatternReopened } from '@maintenance/domain/events/pattern-reopened.event';
import { PatternRevertOver } from '@maintenance/domain/events/pattern-revert-over.event';
import { PatternSearchEnded } from '@maintenance/domain/events/pattern-search-ended.event';
import { PatternSearchedAgain } from '@maintenance/domain/events/pattern-searched-again.event';
import { PatternSettled } from '@maintenance/domain/events/pattern-settled.event';
import { PatternSlotFreed } from '@maintenance/domain/events/pattern-slot-freed.event';
import { PatternSurfaced } from '@maintenance/domain/events/pattern-surfaced.event';
import { CorrectedRuns } from '@maintenance/domain/value-objects/corrected-runs.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { CorrectionPair } from '@maintenance/domain/value-objects/correction-pair.vo';
import { CorrectionPlace } from '@maintenance/domain/value-objects/correction-place.vo';
import { HistoryCheck } from '@maintenance/domain/value-objects/history-check';
import { LessonId } from '@maintenance/domain/value-objects/lesson-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';

export const MAINTENANCE_PAYLOAD_TYPES = [
  PatternChangeJudged,
  PatternChecked,
  PatternFixJudged,
  PatternFixReverted,
  PatternChangeWorse,
  PatternReopened,
  PatternRevertOver,
  PatternSearchEnded,
  PatternSearchedAgain,
  PatternSettled,
  CorrectionRetracted,
  CorrectionRestored,
  CorrectionCausedOutside,
  CorrectionFaultChanged,
  CorrectionFoundNoFault,
  PatternSlotFreed,
  PatternSurfaced,
  CorrectedRuns,
  CorrectionId,
  CorrectionPair,
  CorrectionPlace,
  HistoryCheck,
  LessonId,
  PatternId,
  UsageFinding,
] as const;
