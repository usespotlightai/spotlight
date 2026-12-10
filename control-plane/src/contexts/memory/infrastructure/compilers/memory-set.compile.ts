import type {
  MemorySetCompilerPort,
  MemorySetParseResult,
} from '@memory/application/ports/memory-set-compiler.port';
import { MEMORY_SETS } from '@memory/application/rendering/memory-set-problems';
import type { NamedMemoryFile } from '@memory/domain/aggregates/memory-set.aggregate';
import { InvalidMemoryFileError } from '@memory/domain/exceptions/invalid-memory-file.error';
import { InvalidMemorySetError } from '@memory/domain/exceptions/invalid-memory-set.error';
import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import { MemorySetPlace } from '@memory/domain/value-objects/memory-set-place.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { problemsIn } from '@platform/definitions/definition-schema';
import { Sha256ContentHash } from '@platform/hashing/sha256-content-hash';
import { splitFrontmatter } from '@platform/markdown/frontmatter';
import { InvalidRepositoryError } from '@shared-kernel/domain/exceptions/invalid-repository.error';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

const FRONTMATTER_FIELDS = new Set(['repository', 'paths']);

const memorySetSchema = z.object({
  line: z.string().nullable(),
  station: z.string().nullable(),
  source: z.object({ repository: z.string(), path: z.string() }).nullable(),
  files: z.record(z.string(), z.string()),
});

const frontOf = (text: string): { front: unknown; body: string } => {
  const split = splitFrontmatter(text);

  if (!split) {
    return { front: {}, body: text };
  }

  let front: unknown;

  try {
    front = parseYaml(split.front) ?? {};
  } catch {
    throw new InvalidMemoryFileError(
      null,
      'starts with frontmatter that is not YAML between --- lines',
    );
  }

  return { front, body: split.body };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const repositoryOf = (raw: unknown): Repository | null => {
  if (raw === undefined || raw === null) {
    return null;
  }

  if (typeof raw !== 'string') {
    throw new InvalidMemoryFileError(
      'repository',
      'names its repository as owner/name',
    );
  }

  try {
    return Repository.of(raw);
  } catch (error) {
    if (error instanceof InvalidRepositoryError) {
      throw new InvalidMemoryFileError(
        'repository',
        `names its repository as owner/name, not ${raw}`,
      );
    }
    throw error;
  }
};

const pathsOf = (raw: unknown): MemoryPath[] => {
  if (raw === undefined || raw === null) {
    return [];
  }

  if (!Array.isArray(raw) || raw.some((each) => typeof each !== 'string')) {
    throw new InvalidMemoryFileError(
      'paths',
      'lists the paths it is about as strings',
    );
  }

  return raw.map((each: string) => {
    try {
      return MemoryPath.of(each);
    } catch (error) {
      if (error instanceof InvalidMemoryError) {
        throw new InvalidMemoryFileError('paths', error.message);
      }
      throw error;
    }
  });
};

const bodyOf = (raw: string): MemoryBody => {
  try {
    return MemoryBody.of(raw);
  } catch (error) {
    if (error instanceof InvalidMemoryError) {
      throw new InvalidMemoryFileError(
        null,
        'says what to remember in 1 to 1,000 characters after its frontmatter',
      );
    }
    throw error;
  }
};

/** Reads one memory file: optional YAML frontmatter with only repository and paths, then what to remember. */
const memoryFileOf = (
  content: string,
  hashing: Sha256ContentHash,
): MemoryFile => {
  const { front, body } = frontOf(content);

  if (!isRecord(front)) {
    throw new InvalidMemoryFileError(
      null,
      'has frontmatter that maps repository and paths',
    );
  }

  const unknown = Object.keys(front).filter(
    (each) => !FRONTMATTER_FIELDS.has(each),
  );

  if (unknown.length > 0) {
    throw new InvalidMemoryFileError(
      null,
      `has only repository and paths in its frontmatter, not ${unknown.join(', ')}`,
    );
  }

  return MemoryFile.of({
    content,
    digest: hashing.sha256(content),
    body: bodyOf(body),
    repository: repositoryOf(front['repository']),
    paths: pathsOf(front['paths']),
  });
};

const fileProblem = (
  name: string,
  error: InvalidMemoryFileError,
): ConfigurationProblem =>
  ConfigurationProblem.of({
    path: MEMORY_SETS,
    at: FieldPath.of(
      error.field === 'paths' ? ['files', name, 'paths'] : ['files', name],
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
          file: memoryFileOf(content, this.hashing),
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
