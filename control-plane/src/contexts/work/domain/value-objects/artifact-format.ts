import type { Attachment } from '@work/domain/value-objects/attachment.vo';

export const ARTIFACT_FORMATS = [
  'page',
  'markdown',
  'text',
  'image',
  'file',
] as const;

// How Spotlight shows an artifact. It shows no preview of a file, only a download.
export type ArtifactFormat = (typeof ARTIFACT_FORMATS)[number];

const BY_ENDING: Readonly<Partial<Record<string, ArtifactFormat>>> = {
  html: 'page',
  htm: 'page',
  md: 'markdown',
  markdown: 'markdown',
  txt: 'text',
  log: 'text',
  csv: 'text',
  tsv: 'text',
  json: 'text',
  yaml: 'text',
  yml: 'text',
  xml: 'text',
  sql: 'text',
  diff: 'text',
  patch: 'text',
};

const BY_TYPE: Readonly<Partial<Record<string, ArtifactFormat>>> = {
  'text/html': 'page',
  'text/markdown': 'markdown',
  'application/json': 'text',
  'image/png': 'image',
  'image/jpeg': 'image',
  'image/gif': 'image',
  'image/webp': 'image',
  'image/avif': 'image',
  'image/svg+xml': 'image',
};

const endingOf = (name: string): string =>
  /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';

export const artifactFormatOf = (
  file: Pick<Attachment, 'name' | 'contentType'>,
): ArtifactFormat =>
  BY_TYPE[file.contentType] ??
  BY_ENDING[endingOf(file.name)] ??
  (file.contentType.startsWith('text/') ? 'text' : 'file');
