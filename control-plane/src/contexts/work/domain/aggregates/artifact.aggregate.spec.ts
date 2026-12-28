import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { Artifact } from '@work/domain/aggregates/artifact.aggregate';
import {
  ADA,
  anArtifact,
  BEA,
  fileNamed,
  PUBLISHED_AT,
} from '@work/domain/aggregates/artifact.fake-spec';
import { ArtifactVersion } from '@work/domain/entities/artifact-version.entity';
import { UnknownArtifactError } from '@work/domain/exceptions/unknown-artifact.error';
import { ArtifactAudience } from '@work/domain/value-objects/artifact-audience.vo';
import { ArtifactVersionNumber } from '@work/domain/value-objects/artifact-version-number.vo';
import { describe, expect, it } from 'vitest';

const again = (file = fileNamed('file_2')) => ({
  file,
  runId: RunId.of('run_2'),
  at: new Date('2026-12-27T10:00:00.000Z'),
});

const kinds = (artifact: Artifact | null) =>
  artifact?.pullEvents().map((each) => each.kind);

describe('Artifact', () => {
  it('starts with version 1, for its person only', () => {
    const artifact = anArtifact();

    expect(artifact.latest.number.value).toBe(1);
    expect(artifact.audience.equals(ArtifactAudience.only(ADA))).toBe(true);
    expect(artifact.pullEvents()).toEqual([
      expect.objectContaining({
        kind: 'artifact.published',
        reader: ADA,
        number: ArtifactVersionNumber.first(),
      }),
    ]);
  });

  it('adds a version and keeps the earlier one', () => {
    const next = anArtifact().republish(again());

    expect(next.versions.map((each) => each.file.id.value)).toEqual([
      'file_1',
      'file_2',
    ]);
    expect(next.latest.number.value).toBe(2);
    expect(kinds(next)).toEqual(['artifact.published', 'artifact.published']);
  });

  it('publishes the same file once', () => {
    const artifact = anArtifact();

    expect(artifact.republish(again(fileNamed('file_1')))).toBe(artifact);
  });

  it('is shared with the team by its person, once and for later versions too', () => {
    const shared = anArtifact().shareWithTeam(ADA);

    expect(shared.audience.isTeam).toBe(true);
    expect(shared.shareWithTeam(ADA)).toBe(shared);
    expect(shared.republish(again()).audience.isTeam).toBe(true);
    expect(kinds(shared)).toEqual(['artifact.published', 'artifact.shared']);
  });

  it('is unknown to another person who wants to share it', () => {
    expect(() => anArtifact().shareWithTeam(BEA)).toThrow(UnknownArtifactError);
  });

  it('stays with its person when the agent is deleted, and goes with the agent once shared', () => {
    const kept = anArtifact().withoutAgent();

    expect(kept?.agent).toBeNull();
    expect(kept?.audience.person).toBe(ADA);
    expect(anArtifact().shareWithTeam(ADA).withoutAgent()).toBeNull();
  });

  it('goes with its chat only while it is private', () => {
    expect(anArtifact().goesWithChat).toBe(true);
    expect(anArtifact().shareWithTeam(ADA).goesWithChat).toBe(false);
  });

  it('names every stored file when it is deleted', () => {
    const [deleted] = [
      ...anArtifact().republish(again()).deleted().pullEvents(),
    ].reverse();

    expect(deleted).toMatchObject({
      kind: 'artifact.deleted',
      reader: ADA,
      files: [{ value: 'file_1' }, { value: 'file_2' }],
    });
  });

  it('cannot be read back with a gap in its versions, or with none', () => {
    const { id, workspaceId, teamId, chatId, agent, title, audience } =
      anArtifact();
    const stored = (numbers: readonly number[]) => () =>
      Artifact.rehydrate({
        id,
        workspaceId,
        teamId,
        chatId,
        agent,
        title,
        audience,
        versions: numbers.map((each) =>
          ArtifactVersion.of({
            number: ArtifactVersionNumber.of(each),
            file: fileNamed(`file_${each}`),
            runId: RunId.of('run_1'),
            publishedAt: PUBLISHED_AT,
          }),
        ),
        version: 3,
      });

    expect(stored([])).toThrow(InconsistentStateError);
    expect(stored([1, 3])).toThrow(InconsistentStateError);
    expect(stored([1, 2])().version).toBe(3);
  });
});
