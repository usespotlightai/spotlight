import type { LinesPort } from '@lines/application/ports/lines.port';
import type { StoredLinesPort } from '@maintenance/application/ports/stored-lines.port';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

export class StoredLines implements StoredLinesPort {
  constructor(private readonly lines: LinesPort) {}

  async among(lineIds: readonly LineId[]): Promise<readonly LineId[]> {
    return (await this.lines.stored(lineIds)).map((each) => each.id);
  }
}
