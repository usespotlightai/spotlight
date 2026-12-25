import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

export const STORED_LINES = Symbol('MAINTENANCE_STORED_LINES');

export interface StoredLinesPort {
  // Those of these lines that are there, also when they cannot be read back.
  among(lineIds: readonly LineId[]): Promise<readonly LineId[]>;
}
