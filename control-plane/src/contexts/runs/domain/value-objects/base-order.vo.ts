import { BaseOrderRefusedError } from '@runs/domain/exceptions/base-order-refused.error';
import { StoreSnapshot } from '@runs/domain/value-objects/archive-location.vo';
import type { WarmLine } from '@runs/domain/value-objects/warm-line.vo';
import type { TeamAddress } from '@shared-kernel/domain/value-objects/team-address.vo';
import {
  SnapshotName,
  type WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';

export class BaseOrder {
  private constructor(
    readonly line: WarmLine,
    readonly store: WorkingCopyStoreName,
    readonly name: SnapshotName,
    readonly from: SnapshotName | null,
  ) {}

  static of(input: {
    address: TeamAddress;
    line: WarmLine;
    kept: WorkingCopyStoreName | null;
    name: string;
    from: string | null;
  }): BaseOrder {
    const { address, line, kept } = input;

    if (kept === null) {
      throw new BaseOrderRefusedError(
        'The pool or trust keeps no working copies in a store, so it has no base to build. Give the pool or trust working_copies with a store first.',
      );
    }

    if (!line.placement.workingCopies.isMetBy(kept)) {
      throw new BaseOrderRefusedError(
        `Line ${address.toString()} keeps its working copies in ${line.placement.workingCopies.describe()}, not in the store of the pool or trust, ${kept.value}.`,
      );
    }

    if (line.checkouts.length === 0) {
      throw new BaseOrderRefusedError(
        `Line ${address.toString()} has no repositories, so a base of it would be empty.`,
      );
    }

    const name = SnapshotName.of(input.name);

    if (StoreSnapshot.namesAnArchive(name)) {
      throw new BaseOrderRefusedError(
        `Base ${name.value} starts with spotlight-, which names archives. Choose another name.`,
      );
    }

    const from = input.from === null ? null : SnapshotName.of(input.from);

    if (from?.equals(name)) {
      throw new BaseOrderRefusedError(
        `Base ${name.value} cannot start from itself. Give the new base another name.`,
      );
    }

    return new BaseOrder(line, kept, name, from);
  }

  static unknownLine(address: TeamAddress): BaseOrderRefusedError {
    return new BaseOrderRefusedError(
      `The workspace has no line ${address.toString()}.`,
    );
  }
}
