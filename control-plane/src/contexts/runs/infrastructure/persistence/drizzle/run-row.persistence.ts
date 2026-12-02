import { InvalidRunOrderError } from '@runs/domain/exceptions/invalid-run-order.error';
import type { run } from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';

type Row = typeof run.$inferSelect;

export const storedAs = <T>(id: string, read: () => T): T => {
  try {
    return read();
  } catch (error) {
    if (error instanceof InvalidRunOrderError) {
      throw new InconsistentStateError(
        'run',
        `has an order that no longer reads: ${error.message} (${id})`,
      );
    }

    throw error;
  }
};

export const placementFrom = (
  row: Pick<Row, 'placement' | 'placementImage'>,
): RunnerPlacement =>
  RunnerPlacement.ofLabelGroups(
    row.placement,
    nonEmpty(row.placementImage) ? RunnerImage.of(row.placementImage) : null,
  );
