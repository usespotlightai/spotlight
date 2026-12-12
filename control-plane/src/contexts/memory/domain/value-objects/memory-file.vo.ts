import { InvalidMemoryFileError } from '@memory/domain/exceptions/invalid-memory-file.error';
import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import type { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { InvalidRepositoryError } from '@shared-kernel/domain/exceptions/invalid-repository.error';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

const MAX_MEMORY_PATHS = 20;

const SHA256_HEX = /^[0-9a-f]{64}$/;

const FRONTMATTER = /^---\r?\n((?:[\s\S]*?\r?\n)??)---(?:\r?\n|$)([\s\S]*)$/;

const FRONTMATTER_FIELDS = new Set(['repository', 'paths']);

/** The YAML between a memory file's --- lines as plain data, or that it is not YAML. */
type MemoryFrontmatterDecoding =
  | { readonly decoded: true; readonly value: unknown }
  | { readonly decoded: false };

export type MemoryFrontmatterDecoder = (
  front: string,
) => MemoryFrontmatterDecoding;

const OPENS_LIKE_FRONTMATTER = /^---\r?(?:\n|$)/;

const quoted = (text: string): string => JSON.stringify(text);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const frontOf = (
  content: string,
  decode: MemoryFrontmatterDecoder,
): { front: unknown; body: string } => {
  const split = FRONTMATTER.exec(content);

  if (!split) {
    return { front: {}, body: content };
  }

  const decoding = decode(split[1]);

  if (!decoding.decoded) {
    throw new InvalidMemoryFileError(
      'frontmatter',
      'starts with frontmatter that is not YAML between --- lines',
    );
  }

  return { front: decoding.value ?? {}, body: split[2] };
};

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

const isStrings = (raw: unknown): raw is string[] =>
  Array.isArray(raw) && raw.every((each) => typeof each === 'string');

const pathsOf = (raw: unknown): MemoryPath[] => {
  if (raw === undefined || raw === null) {
    return [];
  }

  if (!isStrings(raw)) {
    throw new InvalidMemoryFileError(
      'paths',
      'lists the paths it is about as strings',
    );
  }

  return raw.map((each) => {
    try {
      return MemoryPath.of(each);
    } catch (error) {
      if (error instanceof InvalidMemoryError) {
        throw new InvalidMemoryFileError(
          'paths',
          `lists paths of 1 to 500 characters inside its repository, not ${each}`,
        );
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
        'body',
        'says what to remember in 1 to 1,000 characters after its frontmatter',
      );
    }
    throw error;
  }
};

/** One memory as its markdown file says it: the text as applied, byte for byte, and what it holds. */
export class MemoryFile {
  private constructor(
    readonly content: string,
    readonly digest: string,
    readonly body: MemoryBody,
    readonly repository: Repository | null,
    readonly paths: readonly MemoryPath[],
  ) {}

  static of(input: {
    content: string;
    digest: string;
    body: MemoryBody;
    repository: Repository | null;
    paths: readonly MemoryPath[];
  }): MemoryFile {
    const paths = input.paths.filter(
      (each, at, all) => all.findIndex((one) => one.equals(each)) === at,
    );

    if (!SHA256_HEX.test(input.digest)) {
      throw new InconsistentStateError(
        'memory file',
        'has a digest that is not a sha256 in hex',
      );
    }

    if (paths.length > 0 && !input.repository) {
      throw new InvalidMemoryFileError(
        'paths',
        'names the repository its paths are in',
      );
    }

    if (paths.length > MAX_MEMORY_PATHS) {
      throw new InvalidMemoryFileError(
        'paths',
        `is about at most ${MAX_MEMORY_PATHS} paths`,
      );
    }

    return new MemoryFile(
      input.content,
      input.digest,
      input.body,
      input.repository,
      paths,
    );
  }

  /**
   * Reads a memory file: optional frontmatter between --- lines that holds only its repository and the paths in it
   * it is about, then what to remember. Throws `InvalidMemoryFileError` naming what is wrong.
   */
  static parse(input: {
    content: string;
    digest: string;
    decode: MemoryFrontmatterDecoder;
  }): MemoryFile {
    const { front, body } = frontOf(input.content, input.decode);

    if (!isRecord(front)) {
      throw new InvalidMemoryFileError(
        'frontmatter',
        'has frontmatter that maps repository and paths',
      );
    }

    const unknown = Object.keys(front).filter(
      (each) => !FRONTMATTER_FIELDS.has(each),
    );

    if (unknown.length > 0) {
      throw new InvalidMemoryFileError(
        'frontmatter',
        `has only repository and paths in its frontmatter, not ${unknown.join(', ')}`,
      );
    }

    return MemoryFile.of({
      content: input.content,
      digest: input.digest,
      body: bodyOf(body),
      repository: repositoryOf(front['repository']),
      paths: pathsOf(front['paths']),
    });
  }

  /**
   * The text of a memory file as Spotlight writes it: frontmatter for the repository and paths it is about, then the
   * memory. A memory about no repository that opens with a --- line gets an empty frontmatter block first, so it reads
   * back as it is.
   */
  static render(input: { body: MemoryBody; scope: MemoryScope }): string {
    const { body } = input;
    const { repository, paths } = input.scope;

    if (!repository) {
      return OPENS_LIKE_FRONTMATTER.test(body.value)
        ? `---\n---\n${body.value}\n`
        : `${body.value}\n`;
    }

    return [
      '---',
      `repository: ${quoted(repository.value)}`,
      ...(paths.length > 0
        ? ['paths:', ...paths.map((each) => `  - ${quoted(each.value)}`)]
        : []),
      '---',
      body.value,
      '',
    ].join('\n');
  }

  sameAs(other: MemoryFile): boolean {
    return this.digest === other.digest;
  }
}
