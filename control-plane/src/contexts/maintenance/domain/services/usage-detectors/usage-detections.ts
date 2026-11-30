import { contextPressure } from '@maintenance/domain/services/usage-detectors/context-pressure';
import { costOutlier } from '@maintenance/domain/services/usage-detectors/cost-outlier';
import { unusedSkill } from '@maintenance/domain/services/usage-detectors/unused-skill';
import type { UsageDetection } from '@maintenance/domain/services/usage-detectors/usage-detection';
import type { UsageRunsDetector } from '@maintenance/domain/value-objects/usage-detector';

export const USAGE_DETECTIONS: Readonly<
  Record<UsageRunsDetector, UsageDetection>
> = {
  'cost-outlier': costOutlier,
  'unused-skill': unusedSkill,
  'context-pressure': contextPressure,
};
