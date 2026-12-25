import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import { describe, expect, it } from 'vitest';

describe('MemoryPath', () => {
  it('passes over a stored path that names nothing, and nothing else', () => {
    expect(MemoryPath.parsed(' ')).toBeNull();
    expect(MemoryPath.parsed(' ./ ')).toBeNull();
    expect(MemoryPath.parsed('src/a.ts')?.value).toBe('src/a.ts');
    expect(() => MemoryPath.parsed('../a')).toThrow(InvalidMemoryError);
  });

  it('is the same path whichever spaces and slashes stand around it', () => {
    for (const raw of ['src/api', ' /src/api/ ', './src/api /', '/ /src/api']) {
      expect(MemoryPath.of(raw).value).toBe('src/api');
    }
  });

  it('keeps a space inside a folder’s name', () => {
    expect(MemoryPath.of('my docs /api').value).toBe('my docs /api');
  });

  it('rejects what names nothing or leaves the repository', () => {
    for (const raw of ['/ ./', ' / ', 'src/..', 'src/.. ', '.. /src/..']) {
      expect(() => MemoryPath.of(raw)).toThrow(InvalidMemoryError);
    }
  });
});
