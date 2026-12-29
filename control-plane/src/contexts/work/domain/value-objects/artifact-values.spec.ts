import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';
import { InvalidArtifactError } from '@work/domain/exceptions/invalid-artifact.error';
import { artifactFormatOf } from '@work/domain/value-objects/artifact-format';
import { ArtifactId } from '@work/domain/value-objects/artifact-id.vo';
import {
  ArtifactTitle,
  MAX_ARTIFACT_TITLE,
} from '@work/domain/value-objects/artifact-title.vo';
import { ArtifactVersionNumber } from '@work/domain/value-objects/artifact-version-number.vo';
import { describe, expect, it } from 'vitest';

describe('ArtifactTitle', () => {
  it('is one line without space around it', () => {
    expect(ArtifactTitle.of('  Release\n notes ').value).toBe('Release notes');
  });

  it('refuses an empty title and one that is too long', () => {
    expect(() => ArtifactTitle.of(' ')).toThrow(InvalidArtifactError);
    expect(() => ArtifactTitle.of('a'.repeat(MAX_ARTIFACT_TITLE + 1))).toThrow(
      InvalidArtifactError,
    );
  });

  it('reads back only what it could have stored', () => {
    expect(ArtifactTitle.rehydrate('Notes').value).toBe('Notes');
    expect(() => ArtifactTitle.rehydrate(' Notes')).toThrow(
      InconsistentStateError,
    );
  });
});

describe('ArtifactVersionNumber', () => {
  it('counts from 1', () => {
    expect(ArtifactVersionNumber.first().next.value).toBe(2);
    expect(() => ArtifactVersionNumber.of(0)).toThrow(InvalidArtifactError);
    expect(() => ArtifactVersionNumber.of(1.5)).toThrow(InvalidArtifactError);
  });
});

describe('ArtifactId', () => {
  it('is never blank', () => {
    expect(() => ArtifactId.of(' ')).toThrow(InvalidIdentifierError);
  });
});

describe('artifactFormatOf', () => {
  it.each([
    ['report.html', 'text/html', 'page'],
    ['report.HTML', 'application/octet-stream', 'page'],
    ['notes.md', 'application/octet-stream', 'markdown'],
    ['notes.md', 'text/plain', 'markdown'],
    ['data.csv', 'text/csv', 'text'],
    ['main.go', 'text/x-go', 'text'],
    ['chart.svg', 'image/svg+xml', 'image'],
    ['scan.tiff', 'image/tiff', 'file'],
    ['report.pdf', 'application/pdf', 'file'],
    ['LICENSE', 'application/octet-stream', 'file'],
  ])('shows %s of type %s as %s', (name, contentType, format) => {
    expect(artifactFormatOf({ name, contentType })).toBe(format);
  });
});
