import { MemoriesUsed } from '@memory/domain/events/memories-used.event';
import type { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import type { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import type { MemoryUse } from '@memory/domain/value-objects/memory-use';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface UsingRun {
  readonly id: RunId;
  readonly workspaceId: WorkspaceId;
  readonly taskId: TaskId | null;
}

/** A memory as a run used it: the revision that stood then, under its key. */
export interface UsedMemory {
  readonly revisionId: MemoryRevisionId;
  readonly key: MemoryKey;
}

export class MemoryUses {
  private constructor(
    readonly run: UsingRun,
    readonly via: MemoryUse,
    readonly memories: readonly UsedMemory[],
    readonly at: Date,
  ) {}

  static of(input: {
    run: UsingRun;
    via: MemoryUse;
    memories: readonly UsedMemory[];
    at: Date;
  }): MemoryUses | null {
    const { run, via, at } = input;
    const memories = input.memories.filter(
      (each, index, all) =>
        all.findIndex((one) => one.revisionId.equals(each.revisionId)) ===
        index,
    );

    return memories.length === 0
      ? null
      : new MemoryUses(run, via, memories, at);
  }

  usedFirst(inserted: readonly MemoryRevisionId[]): MemoriesUsed | null {
    const used = this.memories.filter((each) =>
      inserted.some((one) => one.equals(each.revisionId)),
    );

    return used.length === 0
      ? null
      : new MemoriesUsed(
          this.run.id,
          this.run.workspaceId,
          this.run.taskId,
          this.via,
          used,
        );
  }
}
