import type { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import type { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import type { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';

/** One file of a memory set as it stands: the revision an apply brought in, kept until an apply changes or removes it. */
export class Memory {
  private constructor(
    readonly revisionId: MemoryRevisionId,
    readonly name: MemoryName,
    readonly file: MemoryFile,
    readonly stoodFrom: Date,
  ) {}

  static stood(input: {
    revisionId: MemoryRevisionId;
    name: MemoryName;
    file: MemoryFile;
    at: Date;
  }): Memory {
    return new Memory(input.revisionId, input.name, input.file, input.at);
  }

  static rehydrate(input: {
    revisionId: MemoryRevisionId;
    name: MemoryName;
    file: MemoryFile;
    stoodFrom: Date;
  }): Memory {
    return new Memory(
      input.revisionId,
      input.name,
      input.file,
      input.stoodFrom,
    );
  }

  /** The same memory once the file has this content: itself when unchanged, a new revision otherwise. */
  appliedAs(file: MemoryFile, next: () => MemoryRevisionId, at: Date): Memory {
    return this.file.sameAs(file)
      ? this
      : Memory.stood({ revisionId: next(), name: this.name, file, at });
  }
}
