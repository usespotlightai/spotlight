import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

// What is known of a line that is there, whether or not the rest of it can be read back.
export interface StoredLine {
  readonly id: LineId;
  readonly warmSandboxes: number;
}
