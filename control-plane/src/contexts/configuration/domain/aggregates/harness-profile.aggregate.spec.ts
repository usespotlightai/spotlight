import { HarnessProfile } from '@configuration/domain/aggregates/harness-profile.aggregate';
import { HarnessProfileCreated } from '@configuration/domain/events/harness-profile-created.event';
import { HarnessProfileDeleted } from '@configuration/domain/events/harness-profile-deleted.event';
import { HarnessProfileUpdated } from '@configuration/domain/events/harness-profile-updated.event';
import { HarnessProfileInUseError } from '@configuration/domain/exceptions/harness-profile-in-use.error';
import { HarnessProfileJudgesError } from '@configuration/domain/exceptions/harness-profile-judges.error';
import { HarnessProfileVersionConflictError } from '@configuration/domain/exceptions/harness-profile-version-conflict.error';
import { IncompatibleHarnessProfileError } from '@configuration/domain/exceptions/incompatible-harness-profile.error';
import { MissingSecretsError } from '@configuration/domain/exceptions/missing-secrets.error';
import { SecretsSandboxNotAllowedError } from '@configuration/domain/exceptions/secrets-sandbox-not-allowed.error';
import { HarnessCompatibility } from '@configuration/domain/value-objects/harness-compatibility.vo';
import { HarnessProfileId } from '@configuration/domain/value-objects/harness-profile-id.vo';
import { KnownSecrets } from '@configuration/domain/value-objects/known-secrets.vo';
import { ProfileSettings } from '@configuration/domain/value-objects/profile-settings.vo';
import { StationUses } from '@configuration/domain/value-objects/station-uses.vo';
import { ImmutableFieldError } from '@shared-kernel/domain/exceptions/immutable-field.error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { ProfileKey } from '@shared-kernel/domain/value-objects/profile-key.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it } from 'vitest';

const TEAM = TeamId.of('team_1');

const ID = HarnessProfileId.of('profile_1');

const settings = (ask: string[] = []) =>
  ProfileSettings.fromRaw({
    permissions: { allow: ['read'], ask, deny: [] },
    mcpServers: [],
    native: {},
    secrets: [],
    env: {},
  });

const parsed = (key = 'careful', ask: string[] = []) => ({
  key: ProfileKey.of(key),
  settings: settings(ask),
});

const stored = (version = 3) =>
  HarnessProfile.rehydrate({
    id: ID,
    teamId: TEAM,
    key: ProfileKey.of('careful'),
    settings: settings(),
    version,
  });

const BY = changeActorIn();

const harnessesFinding = (compatibility: HarnessCompatibility) => ({
  compatibilityOf: () => compatibility,
});

const COMPATIBLE = harnessesFinding(HarnessCompatibility.of([]));

const NONE = KnownSecrets.of({ existing: [], sandboxSecrets: [] });

const CAREFUL = {
  resource: 'harness-profile' as const,
  id: 'profile_1',
  key: 'careful',
};

const NAMED = StationUses.of([
  {
    used: ProfileKey.of('careful'),
    line: LineKey.of('delivery'),
    station: StationKey.of('implementation'),
  },
]);

describe('HarnessProfile', () => {
  it('is created for a team under its key, and says so', () => {
    const created = HarnessProfile.create({
      ...parsed(),
      id: ID,
      teamId: TEAM,
      by: BY,
      knownSecrets: NONE,
      harnesses: COMPATIBLE,
    });

    expect(created.isNew).toBe(true);
    expect(created.pullEvents()).toEqual([
      new HarnessProfileCreated(
        ID,
        TEAM,
        ProfileKey.of('careful'),
        ConfigurationChange.created(CAREFUL, BY),
      ),
    ]);
  });

  it('rejects a change made against another version', () => {
    expect(() => stored(3).assertVersion(2)).toThrow(
      HarnessProfileVersionConflictError,
    );
  });

  it('takes new settings, and says so', () => {
    const updated = stored().update(
      parsed('careful', ['execute(git push *)']),
      BY,
      NONE,
      COMPATIBLE,
    );

    expect(updated.settings.permissions.ask).toEqual(['execute(git push *)']);
    expect(updated.pullEvents()).toEqual([
      new HarnessProfileUpdated(
        ID,
        TEAM,
        ProfileKey.of('careful'),
        ConfigurationChange.updated(CAREFUL, BY),
      ),
    ]);
  });

  it('keeps its key for its whole life', () => {
    expect(() => stored().update(parsed('bold'), BY, NONE, COMPATIBLE)).toThrow(
      ImmutableFieldError,
    );
  });

  it('will not be deleted while a station names it', () => {
    expect(() => stored().delete(NAMED, null, BY)).toThrow(
      HarnessProfileInUseError,
    );
    expect(() => stored().delete(NAMED, null, BY)).toThrow(
      /delivery\/implementation/,
    );
  });

  it("will not be deleted while it is the team's judge profile", () => {
    expect(() =>
      stored().delete(StationUses.none(), ProfileKey.of('careful'), BY),
    ).toThrow(HarnessProfileJudgesError);
  });

  it('is deleted when no station names it, and cannot change after', () => {
    const deleted = stored().delete(
      StationUses.of([
        {
          used: ProfileKey.of('bold'),
          line: LineKey.of('delivery'),
          station: StationKey.of('implementation'),
        },
      ]),
      null,
      BY,
    );

    expect(deleted.isDeleted).toBe(true);
    expect(deleted.pullEvents()).toEqual([
      new HarnessProfileDeleted(
        ID,
        TEAM,
        ProfileKey.of('careful'),
        ConfigurationChange.deleted(CAREFUL, BY),
      ),
    ]);
    expect(() => deleted.update(parsed(), BY, NONE, COMPATIBLE)).toThrow(
      InconsistentStateError,
    );
  });

  it('is deleted with its team, whoever still names it', () => {
    const deleted = stored().cascadeDelete(BY);

    expect(deleted.isDeleted).toBe(true);
    expect(deleted.pullEvents()).toEqual([
      new HarnessProfileDeleted(
        ID,
        TEAM,
        ProfileKey.of('careful'),
        ConfigurationChange.deleted(CAREFUL, BY),
      ),
    ]);
  });

  it('names only secrets the workspace has in its MCP servers’ env', () => {
    const referring = {
      key: ProfileKey.of('careful'),
      settings: ProfileSettings.fromRaw({
        permissions: { allow: [], ask: [], deny: [] },
        mcpServers: [
          {
            name: 'linear',
            command: 'npx',
            args: [],
            env: { LINEAR_API_KEY: 'secret.LINEAR_API_KEY' },
          },
        ],
        native: {},
        secrets: [],
        env: {},
      }),
    };
    const existing = [SecretName.of('LINEAR_API_KEY')];

    expect(() =>
      HarnessProfile.create({
        ...referring,
        id: ID,
        teamId: TEAM,
        by: BY,
        knownSecrets: NONE,
        harnesses: COMPATIBLE,
      }),
    ).toThrow(MissingSecretsError);
    expect(() => stored().update(referring, BY, NONE, COMPATIBLE)).toThrow(
      MissingSecretsError,
    );
    expect(
      stored()
        .update(
          referring,
          BY,
          KnownSecrets.of({ existing, sandboxSecrets: [] }),
          COMPATIBLE,
        )
        .settings.uses(existing[0]),
    ).toBe(true);
  });

  it('puts in the sandbox only secrets that allow it', () => {
    const putting = {
      key: ProfileKey.of('careful'),
      settings: ProfileSettings.fromRaw({
        permissions: { allow: [], ask: [], deny: [] },
        mcpServers: [],
        native: {},
        secrets: [],
        env: { GITHUB_APP_PRIVATE_KEY: 'DEV_GITHUB_APP_KEY' },
      }),
    };
    const key = SecretName.of('DEV_GITHUB_APP_KEY');

    expect(() =>
      HarnessProfile.create({
        ...putting,
        id: ID,
        teamId: TEAM,
        by: BY,
        knownSecrets: KnownSecrets.of({
          existing: [key],
          sandboxSecrets: [],
        }),
        harnesses: COMPATIBLE,
      }),
    ).toThrow(SecretsSandboxNotAllowedError);
    expect(() => stored().update(putting, BY, NONE, COMPATIBLE)).toThrow(
      MissingSecretsError,
    );
    expect(() =>
      stored().update(
        putting,
        BY,
        KnownSecrets.of({ existing: [key], sandboxSecrets: [] }),
        COMPATIBLE,
      ),
    ).toThrow(SecretsSandboxNotAllowedError);
    expect(
      stored()
        .update(
          putting,
          BY,
          KnownSecrets.of({ existing: [key], sandboxSecrets: [key] }),
          COMPATIBLE,
        )
        .settings.exposes(key),
    ).toBe(true);
  });

  it('is neither created nor changed while no harness can apply it as written', () => {
    const incompatible = harnessesFinding(
      HarnessCompatibility.of([
        { at: FieldPath.of(['native', 'gone']), reason: 'names no harness' },
      ]),
    );

    expect(() =>
      HarnessProfile.create({
        ...parsed(),
        id: ID,
        teamId: TEAM,
        by: BY,
        knownSecrets: NONE,
        harnesses: incompatible,
      }),
    ).toThrow(IncompatibleHarnessProfileError);
    expect(() => stored().update(parsed(), BY, NONE, incompatible)).toThrow(
      IncompatibleHarnessProfileError,
    );
  });
});
