import type {
  MemorySetCompilerPort,
  MemorySetParseResult,
} from '@memory/application/ports/memory-set-compiler.port';
import { MEMORY_SETS } from '@memory/application/rendering/memory-set-problems';
import type { NamedMemoryFile } from '@memory/domain/aggregates/memory-set.aggregate';
import { InvalidMemoryFileError } from '@memory/domain/exceptions/invalid-memory-file.error';
import { InvalidMemorySetError } from '@memory/domain/exceptions/invalid-memory-set.error';
import {
  MemoryFile,
  type MemoryFrontmatterDecoder,
} from '@memory/domain/value-objects/memory-file.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemorySetPlace } from '@memory/domain/value-objects/memory-set-place.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { problemsIn } from '@platform/definitions/definition-schema';
import { Sha256ContentHash } from '@platform/hashing/sha256-content-hash';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { parse as parseYaml, YAMLError } from 'yaml';
import { z } from 'zod';

const memorySetSchema = z.object({
  line: z.string().nullable(),
  station: z.string().nullable(),
  source: z.object({ repository: z.string(), path: z.string() }).nullable(),
  files: z.record(z.string(), z.string()),
});

const yamlDecoded: MemoryFrontmatterDecoder = (front) => {
  try {
    return { decoded: true, value: parseYaml(front) };
  } catch (error) {
    if (error instanceof YAMLError) {
      return { decoded: false };
    }
    throw error;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const fileProblem = (
  name: string,
  error: InvalidMemoryFileError,
): ConfigurationProblem =>
  ConfigurationProblem.of({
    path: MEMORY_SETS,
    at: FieldPath.of(
      error.problem === 'paths' ? ['files', name, 'paths'] : ['files', name],
    ),
    reason: error.because,
  });

const setProblem = (error: InvalidMemorySetError): ConfigurationProblem =>
  ConfigurationProblem.of({
    path: MEMORY_SETS,
    at: FieldPath.of([...error.field]),
    reason: error.because,
  });

export class MemorySetCompiler implements MemorySetCompilerPort {
  constructor(private readonly hashing: Sha256ContentHash) {}

  compile(input: unknown): MemorySetParseResult {
    const read = memorySetSchema.safeParse(
      isRecord(input)
        ? {
            line: input['line'] ?? null,
            station: input['station'] ?? null,
            source: input['source'] ?? null,
            files: input['files'] ?? {},
          }
        : input,
    );

    if (!read.success) {
      return { ok: false, problems: problemsIn(MEMORY_SETS, read.error) };
    }

    const problems: ConfigurationProblem[] = [];
    const files: NamedMemoryFile[] = [];
    let keys = { line: read.data.line, station: read.data.station };
    let source: MemorySetSource | null = null;

    try {
      keys = MemorySetPlace.keys(keys);
    } catch (error) {
      if (!(error instanceof InvalidMemorySetError)) {
        throw error;
      }
      problems.push(setProblem(error));
    }

    try {
      source = read.data.source && MemorySetSource.of(read.data.source);
    } catch (error) {
      if (!(error instanceof InvalidMemorySetError)) {
        throw error;
      }
      problems.push(setProblem(error));
    }

    for (const [name, content] of Object.entries(read.data.files)) {
      try {
        files.push({
          name: MemoryName.of(name),
          file: MemoryFile.parse({
            content,
            digest: this.hashing.sha256(content),
            decode: yamlDecoded,
          }),
        });
      } catch (error) {
        if (!(error instanceof InvalidMemoryFileError)) {
          throw error;
        }
        problems.push(fileProblem(name, error));
      }
    }

    return problems.length > 0
      ? { ok: false, problems }
      : { ok: true, keys, source, files };
  }
}
