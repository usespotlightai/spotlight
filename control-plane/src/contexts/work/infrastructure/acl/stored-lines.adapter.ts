import type { LinesPort } from '@lines/application/ports/lines.port';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StoredLinesPort } from '@work/application/ports/stored-lines.port';

export class StoredLines implements StoredLinesPort {
  constructor(private readonly lines: LinesPort) {}

  async among(lineIds: readonly LineId[]): Promise<readonly LineId[]> {
    return (await this.lines.stored(lineIds)).map((each) => each.id);
  }
}
