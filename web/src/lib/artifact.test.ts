import { describe, expect, it } from 'vitest';

import type {
  ArtifactResponseDto,
  ArtifactVersionResponseDto,
} from '@/lib/api';
import { canShow, publishedBy, versionOf } from '@/lib/artifact';

const version = (
  number: number,
  more: Partial<ArtifactVersionResponseDto> = {},
): ArtifactVersionResponseDto => ({
  number,
  format: 'markdown',
  fileName: 'report.md',
  size: 100,
  runId: `run_${number}`,
  publishedAt: `2026-12-0${number}T09:00:00.000Z`,
  ...more,
});

const artifact = (
  id: string,
  versions: ArtifactVersionResponseDto[],
): ArtifactResponseDto => ({
  id,
  title: id,
  agentId: 'juno',
  sharedWithTeam: true,
  versions,
});

describe('versionOf', () => {
  const report = artifact('report', [version(2), version(1)]);

  it('is the version asked for', () => {
    expect(versionOf(report, 1).number).toBe(1);
  });

  it('is the latest where none is asked for, or that one is gone', () => {
    expect(versionOf(report, null).number).toBe(2);
    expect(versionOf(report, 7).number).toBe(2);
  });
});

describe('publishedBy', () => {
  it('finds the versions of a run, in the order it published them', () => {
    const later = artifact('later', [version(3, { runId: 'run' })]);
    const earlier = artifact('earlier', [
      version(2, { runId: 'run' }),
      version(1),
    ]);

    expect(publishedBy([later, earlier], 'run')).toEqual([
      { artifactId: 'earlier', version: 2 },
      { artifactId: 'later', version: 3 },
    ]);
  });

  it('shows the last version where a run published an artifact twice', () => {
    const twice = artifact('twice', [
      version(2, { runId: 'run' }),
      version(1, { runId: 'run' }),
    ]);

    expect(publishedBy([twice], 'run')).toEqual([
      { artifactId: 'twice', version: 2 },
    ]);
  });

  it('is empty for a run that published nothing', () => {
    expect(publishedBy([artifact('report', [version(1)])], 'run')).toEqual([]);
  });
});

describe('canShow', () => {
  it('shows pages, images and text, and no other file', () => {
    expect(canShow(version(1, { format: 'page' }))).toBe(true);
    expect(canShow(version(1, { format: 'image' }))).toBe(true);
    expect(canShow(version(1, { format: 'text' }))).toBe(true);
    expect(canShow(version(1, { format: 'file' }))).toBe(false);
  });

  it('leaves text that would freeze the page to a download', () => {
    const size = 2 * 1024 * 1024;

    expect(canShow(version(1, { size }))).toBe(false);
    expect(canShow(version(1, { format: 'page', size }))).toBe(true);
  });
});
