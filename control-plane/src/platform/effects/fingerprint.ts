import { createHash } from 'node:crypto';

import { canonicalJson } from '@shared-kernel/domain/canonical-json';

export const fingerprintOf = (request: unknown): string =>
  createHash('sha256')
    .update(canonicalJson(request ?? null))
    .digest('hex');
