import { createHash } from 'node:crypto';

import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { ProfileKey } from '@shared-kernel/domain/value-objects/profile-key.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import {
  type ConfiguredOrder,
  stationConfigOf,
} from '@work/domain/services/station-config-of';
import {
  judgeOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { LineRepositories } from '@work/domain/value-objects/line-repositories.vo';
import { StationConfig } from '@work/domain/value-objects/station-config.vo';
import type { Station } from '@work/domain/value-objects/station.vo';
import { describe, expect, it } from 'vitest';

const sha256 = (text: string): string =>
  createHash('sha256').update(text).digest('hex');

const LINE = {
  image: null,
  repositories: LineRepositories.none(),
};

const ORDER: ConfiguredOrder = {
  harness: HarnessId.of('claude-code'),
  model: null,
  effort: null,
  enabled: {
    profile: null,
    stationTools: [],
    toolsOnMarks: [],
    tools: [],
    builtInSkills: [],
    teamSkills: [],
    pinned: [],
    refusals: [],
  },
};

const CLAIMS = ['It changes only what the task requests.'];

const station = (
  over: Partial<Parameters<typeof stationOf>[0]> = {},
): Station =>
  stationOf({
    id: StationId.of('station_1'),
    key: StationKey.of('implementation'),
    name: StationName.of('Implementation'),
    position: 1,
    color: '#a3a8b0',
    ...over,
  });

const configured = (
  at: Station,
  order: ConfiguredOrder = ORDER,
  memoryFiles: readonly { key: string; digest: string }[] = [],
) =>
  stationConfigOf(
    { station: at, line: LINE, order, folders: [], memoryFiles },
    sha256,
  );

describe('stationConfigOf', () => {
  it('fingerprints a station where no memory file stands as it was before stations read them', () => {
    const { parts } = configured(station());

    expect(parts.memoryFiles).toEqual([]);
    expect(StationConfig.canonical(parts)).not.toContain('memoryFiles');
    expect(configured(station(), ORDER, []).fingerprint).toBe(
      configured(station()).fingerprint,
    );
  });

  it('names each memory file that stands at the station by its key and digest', () => {
    const one = configured(station(), ORDER, [
      { key: 'delivery/uploads-retry', digest: sha256('retry') },
      { key: 'team-rule', digest: sha256('rule') },
    ]);
    const other = configured(station(), ORDER, [
      { key: 'team-rule', digest: sha256('rule') },
      { key: 'delivery/uploads-retry', digest: sha256('retry twice') },
    ]);

    expect(one.parts.memoryFiles).toEqual([
      { key: 'delivery/uploads-retry', digest: sha256('retry') },
      { key: 'team-rule', digest: sha256('rule') },
    ]);
    expect(other.sameAs(one)).toBe(false);
    expect(other.changesFrom(one)).toEqual([
      {
        part: 'memory',
        name: 'delivery/uploads-retry',
        kind: 'changed',
        was: null,
        now: null,
      },
    ]);
  });

  it('configures the judge by the hash of its claims and pass threshold', () => {
    const judged = station({
      judge: judgeOf({
        claims: CLAIMS,
      }),
    });

    expect(configured(judged).parts.judge).toEqual({
      rubricHash: sha256(JSON.stringify({ claims: CLAIMS, passThreshold: 1 })),
    });
  });

  it('changes the judge’s hash when its claims or its pass threshold change', () => {
    const judgedBy = (passThreshold: number) =>
      configured(
        station({
          judge: judgeOf({
            claims: ['It retries.'],
            passThreshold,
          }),
        }),
      ).parts.judge?.rubricHash;

    expect(judgedBy(1)).not.toBe(judgedBy(0.5));
    expect(judgedBy(1)).not.toBe(
      configured(
        station({
          judge: judgeOf({
            claims: CLAIMS,
          }),
        }),
      ).parts.judge?.rubricHash,
    );
  });

  it('lists only the station’s tools, not those its task’s marks enable', () => {
    const PULL_REQUEST = Tool.of('pull-request');
    const ISSUE = Tool.of('sentry.get-issue');
    const unmarked = configured(station(), {
      ...ORDER,
      enabled: {
        ...ORDER.enabled,
        profile: null,
        stationTools: [PULL_REQUEST],
        toolsOnMarks: [],
        tools: [PULL_REQUEST],
      },
    });
    const marked = configured(station(), {
      ...ORDER,
      enabled: {
        ...ORDER.enabled,
        profile: null,
        stationTools: [PULL_REQUEST],
        toolsOnMarks: [ISSUE],
        tools: [PULL_REQUEST, ISSUE],
      },
    });

    expect(marked.parts.tools).toEqual(['pull-request']);
    expect(marked.fingerprint).toBe(unmarked.fingerprint);
  });

  describe('the secrets its profile has egress inject', () => {
    const profiled = (secrets: readonly string[]) =>
      configured(station(), {
        ...ORDER,
        enabled: {
          ...ORDER.enabled,
          profile: {
            key: ProfileKey.of('careful'),
            rules: [],
            mcpServers: [],
            native: {},
            secrets: [],
            injectedSecrets: secrets.map((each) => SecretName.of(each)),
            sandboxEnv: [],
          },
          stationTools: [],
          toolsOnMarks: [],
          tools: [],
        },
      });

    it('are part of the profile’s settings, even where it names none', () => {
      expect(profiled(['STAGING_VIEWER']).parts.profile?.settings).toEqual(
        expect.objectContaining({ injectedSecrets: ['STAGING_VIEWER'] }),
      );
      expect(profiled([]).parts.profile?.settings).toEqual(
        expect.objectContaining({ injectedSecrets: [] }),
      );
    });

    it('change the station’s config when they change', () => {
      expect(profiled(['STAGING_VIEWER']).fingerprint).not.toBe(
        profiled([]).fingerprint,
      );
    });
  });

  describe('the secrets its profile puts in the sandbox', () => {
    const profiled = (
      sandboxEnv: readonly { variable: string; secret: string }[],
    ) =>
      configured(station(), {
        ...ORDER,
        enabled: {
          ...ORDER.enabled,
          profile: {
            key: ProfileKey.of('careful'),
            rules: [],
            mcpServers: [],
            native: {},
            secrets: [],
            injectedSecrets: [],
            sandboxEnv: sandboxEnv.map(({ variable, secret }) => ({
              variable,
              secret: SecretName.of(secret),
            })),
          },
          stationTools: [],
          toolsOnMarks: [],
          tools: [],
        },
      });
    const APP_KEY = {
      variable: 'GITHUB_APP_PRIVATE_KEY',
      secret: 'DEV_GITHUB_APP_KEY',
    };

    it('are part of the profile’s settings, even where it names none', () => {
      expect(profiled([APP_KEY]).parts.profile?.settings).toEqual(
        expect.objectContaining({ sandboxEnv: [APP_KEY] }),
      );
      expect(profiled([]).parts.profile?.settings).toEqual(
        expect.objectContaining({ sandboxEnv: [] }),
      );
    });

    it('change the station’s config when they change', () => {
      expect(profiled([APP_KEY]).fingerprint).not.toBe(
        profiled([]).fingerprint,
      );
    });
  });

  it('configures no judge on a station without one', () => {
    expect(configured(station()).parts).not.toHaveProperty('judge');
  });
});
