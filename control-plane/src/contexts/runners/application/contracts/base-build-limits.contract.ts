import { spokenDuration } from '@runners/domain/services/spoken-duration';
import {
  BASE_BUILD_MAX_ERROR_LENGTH,
  BASE_BUILD_WINDOW_MS,
  BASE_CLAIM_WINDOW_MS,
  BASE_NAME_REUSE_MS,
} from '@runners/domain/value-objects/base-build.vo';

interface BaseBuildLimits {
  readonly claimWindow: string;
  readonly reportWindow: string;
  readonly nameReuse: string;
  readonly maxErrorLength: number;
}

export const BASE_BUILD_LIMITS: BaseBuildLimits = {
  claimWindow: spokenDuration(BASE_CLAIM_WINDOW_MS),
  reportWindow: spokenDuration(BASE_BUILD_WINDOW_MS),
  nameReuse: spokenDuration(BASE_NAME_REUSE_MS),
  maxErrorLength: BASE_BUILD_MAX_ERROR_LENGTH,
};
