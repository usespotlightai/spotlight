import type {
  ArtifactResponseDto,
  ArtifactVersionResponseDto,
} from '@/lib/api';

// Text larger than this would freeze the page, so it can only be downloaded.
const SHOWN_TEXT_BYTES = 1024 * 1024;

// One version of an artifact, as an agent's message shows it.
export type PublishedVersion = {
  readonly artifactId: string;
  readonly version: number;
};

export const versionOf = (
  artifact: ArtifactResponseDto,
  number: number | null,
): ArtifactVersionResponseDto =>
  artifact.versions.find((each) => each.number === number) ??
  artifact.versions[0];

/** What a run published, in the order it published it. */
export const publishedBy = (
  artifacts: readonly ArtifactResponseDto[],
  runId: string,
): readonly PublishedVersion[] =>
  artifacts
    .flatMap(({ id, versions }) =>
      versions
        .filter((version) => version.runId === runId)
        .slice(0, 1)
        .map(({ number, publishedAt }) => ({
          artifactId: id,
          version: number,
          publishedAt,
        })),
    )
    .sort((a, b) => a.publishedAt.localeCompare(b.publishedAt))
    .map(({ artifactId, version }) => ({ artifactId, version }));

export const canShow = ({
  format,
  size,
}: ArtifactVersionResponseDto): boolean =>
  format === 'page' ||
  format === 'image' ||
  (format !== 'file' && size <= SHOWN_TEXT_BYTES);
