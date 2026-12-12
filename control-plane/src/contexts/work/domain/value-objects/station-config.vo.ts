import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { Tool } from '@shared-kernel/domain/value-objects/tool.vo';

const SHA256_HEX = /^[0-9a-f]{64}$/;

const textOrder = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

interface ConfiguredProfile {
  readonly key: string;
  readonly settings: unknown;
}

interface ConfiguredRepository {
  readonly name: string;
  readonly setup: string | null;
}

interface ConfiguredSkill {
  readonly key: string;
  readonly hash: string;
}

interface ConfiguredMemoryFile {
  readonly key: string;
  readonly digest: string;
}

interface ConfiguredJudge {
  readonly rubricHash: string;
}

export interface StationConfigParts {
  readonly prompt: string | null;
  readonly harness: string;
  readonly model: string | null;
  readonly effort: string | null;
  readonly profile: ConfiguredProfile | null;
  readonly image: string | null;
  readonly repositories: readonly ConfiguredRepository[];
  readonly skills: readonly ConfiguredSkill[];
  readonly tools: readonly string[];
  readonly decisions: boolean;
  readonly memories: boolean;
  readonly memoryFiles: readonly ConfiguredMemoryFile[];
  readonly judge?: ConfiguredJudge;
}

const CONFIG_PARTS = [
  'prompt',
  'harness',
  'model',
  'effort',
  'profile',
  'image',
  'repository',
  'skill',
  'tool',
  'decisions',
  'memories',
  'memory',
  'judge',
] as const;

type ConfigPart = (typeof CONFIG_PARTS)[number];

type ConfigChangeKind = 'added' | 'removed' | 'changed';

export interface ConfigChange {
  readonly part: ConfigPart;
  readonly name: string | null;
  readonly kind: ConfigChangeKind;
  readonly was: string | null;
  readonly now: string | null;
}

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }

  if (value !== null && typeof value === 'object') {
    const entries: [string, unknown][] = Object.entries(value);

    return Object.fromEntries(
      entries
        .sort(([one], [other]) => textOrder(one, other))
        .map(([key, each]) => [key, canonical(each)]),
    );
  }

  return value;
};

const canonicalText = (value: unknown): string =>
  JSON.stringify(canonical(value));

/** The parts as fingerprinted: a config that reads no memory file is named as it was before stations read them. */
const fingerprinted = ({
  memoryFiles,
  ...rest
}: StationConfigParts): Record<string, unknown> =>
  memoryFiles.length > 0 ? { ...rest, memoryFiles } : rest;

const ordered = (parts: StationConfigParts): StationConfigParts => ({
  prompt: parts.prompt,
  harness: parts.harness,
  model: parts.model,
  effort: parts.effort,
  profile: parts.profile
    ? { key: parts.profile.key, settings: canonical(parts.profile.settings) }
    : null,
  image: parts.image,
  repositories: [...parts.repositories]
    .map((each) => ({ name: each.name, setup: each.setup }))
    .sort((a, b) => textOrder(a.name, b.name)),
  skills: [...parts.skills]
    .map((each) => ({ key: each.key, hash: each.hash }))
    .sort((a, b) => textOrder(a.key, b.key)),
  tools: [...new Set(parts.tools)].sort(textOrder),
  decisions: parts.decisions,
  memories: parts.memories,
  memoryFiles: [...parts.memoryFiles]
    .map((each) => ({ key: each.key, digest: each.digest }))
    .sort((a, b) => textOrder(a.key, b.key)),
  ...(parts.judge
    ? {
        judge: {
          rubricHash: parts.judge.rubricHash,
        },
      }
    : {}),
});

const valueChange = (
  part: ConfigPart,
  was: string | null,
  now: string | null,
): ConfigChange[] => {
  if (was === now) {
    return [];
  }

  const kind: ConfigChangeKind =
    was === null ? 'added' : now === null ? 'removed' : 'changed';

  return [
    {
      part,
      name: null,
      kind,
      was,
      now,
    },
  ];
};

const namedChanges = <T>(
  part: ConfigPart,
  earlier: readonly T[],
  later: readonly T[],
  nameOf: (each: T) => string,
  shownOf: (each: T) => string | null,
  sameOf: (one: T, other: T) => boolean,
): ConfigChange[] => {
  const names = [
    ...new Set([...earlier.map(nameOf), ...later.map(nameOf)]),
  ].sort(textOrder);

  return names.flatMap((name): ConfigChange[] => {
    const was = earlier.find((each) => nameOf(each) === name);
    const now = later.find((each) => nameOf(each) === name);

    if (was === undefined && now !== undefined) {
      return [{ part, name, kind: 'added', was: null, now: shownOf(now) }];
    }

    if (was !== undefined && now === undefined) {
      return [{ part, name, kind: 'removed', was: shownOf(was), now: null }];
    }

    if (was !== undefined && now !== undefined && !sameOf(was, now)) {
      return [
        { part, name, kind: 'changed', was: shownOf(was), now: shownOf(now) },
      ];
    }

    return [];
  });
};

const switched = (value: boolean): string => (value ? 'on' : 'off');

const judgeChanges = (
  was: ConfiguredJudge | undefined,
  now: ConfiguredJudge | undefined,
): ConfigChange[] => {
  if (!was || !now) {
    return was === now
      ? []
      : [
          {
            part: 'judge',
            name: null,
            kind: was ? 'removed' : 'added',
            was: null,
            now: null,
          },
        ];
  }

  return was.rubricHash === now.rubricHash
    ? []
    : [
        {
          part: 'judge',
          name: 'claims',
          kind: 'changed',
          was: null,
          now: null,
        },
      ];
};

export class StationConfig {
  private constructor(
    readonly parts: StationConfigParts,
    readonly fingerprint: string,
  ) {}

  lists(tool: Tool): boolean {
    return this.parts.tools.includes(tool.value);
  }

  static canonical(parts: StationConfigParts): string {
    return canonicalText(fingerprinted(ordered(parts)));
  }

  static agentFingerprintOf(
    parts: StationConfigParts,
    fingerprintOf: (canonical: string) => string,
  ): string {
    const { judge: _judge, ...agent } = fingerprinted(ordered(parts));

    return fingerprintOf(canonicalText(agent));
  }

  static of(
    parts: StationConfigParts,
    fingerprintOf: (canonical: string) => string,
  ): StationConfig {
    const sorted = ordered(parts);

    return StationConfig.rehydrate(
      sorted,
      fingerprintOf(canonicalText(fingerprinted(sorted))),
    );
  }

  static rehydrate(
    parts: StationConfigParts,
    fingerprint: string,
  ): StationConfig {
    if (!SHA256_HEX.test(fingerprint)) {
      throw new InconsistentStateError(
        'dispatch',
        'names its station config by something other than a SHA-256',
      );
    }

    if (!parts.harness.trim()) {
      throw new InconsistentStateError(
        'dispatch',
        'was configured without a harness',
      );
    }

    return new StationConfig(ordered(parts), fingerprint);
  }

  changesFrom(earlier: StationConfig): readonly ConfigChange[] {
    if (this.sameAs(earlier)) {
      return [];
    }

    const was = earlier.parts;
    const now = this.parts;

    return [
      ...valueChange('prompt', was.prompt, now.prompt),
      ...valueChange('harness', was.harness, now.harness),
      ...valueChange('model', was.model, now.model),
      ...valueChange('effort', was.effort, now.effort),
      ...(was.profile?.key !== now.profile?.key
        ? valueChange(
            'profile',
            was.profile?.key ?? null,
            now.profile?.key ?? null,
          )
        : was.profile &&
            now.profile &&
            canonicalText(was.profile.settings) !==
              canonicalText(now.profile.settings)
          ? [
              {
                part: 'profile' as const,
                name: now.profile.key,
                kind: 'changed' as const,
                was: null,
                now: null,
              },
            ]
          : []),
      ...valueChange('image', was.image, now.image),
      ...namedChanges(
        'repository',
        was.repositories,
        now.repositories,
        (each) => each.name,
        (each) => each.setup,
        (one, other) => one.setup === other.setup,
      ),
      ...namedChanges(
        'skill',
        was.skills,
        now.skills,
        (each) => each.key,
        () => null,
        (one, other) => one.hash === other.hash,
      ),
      ...namedChanges(
        'tool',
        was.tools,
        now.tools,
        (each) => each,
        () => null,
        () => true,
      ),
      ...valueChange(
        'decisions',
        switched(was.decisions),
        switched(now.decisions),
      ),
      ...valueChange(
        'memories',
        switched(was.memories),
        switched(now.memories),
      ),
      ...namedChanges(
        'memory',
        was.memoryFiles,
        now.memoryFiles,
        (each) => each.key,
        () => null,
        (one, other) => one.digest === other.digest,
      ),
      ...judgeChanges(was.judge, now.judge),
    ];
  }

  sameAs(other: StationConfig): boolean {
    return this.fingerprint === other.fingerprint;
  }

  equals(other: StationConfig): boolean {
    return this.sameAs(other);
  }
}
