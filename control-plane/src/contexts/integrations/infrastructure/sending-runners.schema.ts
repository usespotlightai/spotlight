import { refinedBy } from '@platform/definitions/definition-schema';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { z } from 'zod';

export const sendingRunnersSchema = z
  .array(z.string().trim())
  .superRefine(refinedBy(RunnerPlacement.of));
