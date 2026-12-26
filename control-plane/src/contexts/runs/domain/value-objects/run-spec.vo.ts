import { InvalidRunSpecError } from '@runs/domain/exceptions/invalid-run-spec.error';
import type { HarnessSession } from '@runs/domain/value-objects/harness-session.vo';
import {
  type BriefingSection,
  HookBriefing,
  type HookBriefingParts,
  type SkippedHook,
} from '@runs/domain/value-objects/run-briefing.vo';
import { isRunnerVariable } from '@runs/domain/value-objects/runner-variables';
import type { WarmCheckout } from '@runs/domain/value-objects/warm-line.vo';
import { distinct } from '@shared-kernel/domain/distinct';
import type { JsonObject } from '@shared-kernel/domain/json-value';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentCommand } from '@shared-kernel/domain/value-objects/agent-command.vo';
import { isEnvironmentVariableName } from '@shared-kernel/domain/value-objects/environment-variable-name';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';

export interface RunCheckout {
  readonly remote: string;
  readonly repository?: string;
  readonly path?: string;
  readonly branch?: string;
  readonly base?: string;
  readonly ref?: string;
  readonly diffOf?: 'commits';
  readonly setup?: string;
}

export interface SessionOption {
  readonly id: string;
  readonly value: string;
  readonly optional?: boolean;
}

export const HARNESS_PROTOCOLS = ['acp/1', 'acp/2'] as const;

export type HarnessProtocol = (typeof HARNESS_PROTOCOLS)[number];

export const isHarnessProtocol = (value: unknown): value is HarnessProtocol =>
  HARNESS_PROTOCOLS.some((each) => each === value);

export interface RunCommand {
  readonly executable: string;
  readonly args: readonly string[];
  readonly protocol?: HarnessProtocol;
  readonly env?: Readonly<Record<string, string>>;
  readonly sessionOptions?: readonly SessionOption[];
  // Takes a model id as its last argument, and prints "known" when the harness knows its price.
  readonly priceProbe?: readonly string[];
}

interface RunHandover {
  readonly options: readonly string[];
  readonly resumeOptions?: readonly string[];
  readonly noteLimit: number;
  readonly owesPullRequest?: boolean;
}

export interface RunAsk {
  readonly next: string;
  readonly suggest?: string;
  readonly note?: string;
}

export interface RunResume {
  readonly sessionId?: string;
  readonly resumeSession?: boolean;
  readonly followUp?: string;
  /** The hand-over its last turn ended on, which a person's answer resumes. */
  readonly asked?: RunAsk;
}

export interface RunToolInput {
  readonly name: string;
  readonly schema: JsonObject;
  readonly description?: string;
  readonly required: boolean;
  readonly defaulted: boolean;
  readonly stdin: boolean;
}

export interface RunToolApproval {
  readonly because: string;
}

export interface RunToolManifest {
  readonly name: string;
  readonly description: string;
  readonly inputs: readonly RunToolInput[];
  readonly approval: RunToolApproval | null;
  readonly integration?: string;
  readonly output?: JsonObject;
  readonly readOnly?: true;
  /** The runner answers it with a stand-in and calls nothing outside the sandbox. */
  readonly standIn?: true;
}

export interface RunChangedTools {
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

export interface RunToolChange {
  readonly removed: readonly Tool[];
  readonly added: readonly RunToolManifest[];
}

export const NO_TOOL_CHANGE: RunToolChange = { removed: [], added: [] };

export interface RunFile {
  readonly path: string;
  readonly text: string;
}

export interface RunMcpServer {
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly env: readonly { readonly name: string; readonly value: string }[];
}

export interface RunHarnessSetup {
  readonly files: readonly RunFile[];
  readonly session?: Readonly<Record<string, unknown>>;
  readonly mcpServers: readonly RunMcpServer[];
  readonly askKinds: readonly string[];
}

export interface RunSandboxVariable {
  readonly variable: string;
  readonly secret: string;
}

export interface RunAttachment {
  readonly id: string;
  readonly path: string;
}

export interface RunSpecParts {
  readonly checkouts?: readonly RunCheckout[];
  readonly command: RunCommand;
  readonly briefing: string;
  readonly hookBriefing?: HookBriefingParts;
  readonly handover: RunHandover;
  readonly resume: RunResume;
  readonly skills?: readonly RunFile[];
  readonly skillHomes?: readonly string[];
  readonly manifest?: readonly RunToolManifest[];
  readonly changedTools?: RunChangedTools;
  readonly catalog?: readonly string[];
  readonly attachments?: readonly RunAttachment[];
  readonly diffs?: boolean;
  readonly check?: string;
  readonly startingPoint?: boolean;
  readonly harnessSetup?: RunHarnessSetup;
  readonly settingFiles?: readonly string[];
  readonly injectedSecrets?: readonly string[];
  readonly sandboxEnv?: readonly RunSandboxVariable[];
  readonly harnessKeys?: readonly string[];
  /** The agent commands the briefing has the agent run, as in `maintenance check`; a runner whose CLI lacks one refuses the run. */
  readonly agentCommands?: readonly string[];
}

export const RUN_SPEC_FIELDS = [
  'checkouts',
  'command',
  'briefing',
  'hookBriefing',
  'handover',
  'resume',
  'skills',
  'skillHomes',
  'manifest',
  'changedTools',
  'catalog',
  'attachments',
  'diffs',
  'check',
  'startingPoint',
  'harnessSetup',
  'settingFiles',
  'injectedSecrets',
  'sandboxEnv',
  'harnessKeys',
  'agentCommands',
] as const satisfies readonly (keyof RunSpecParts)[];

const outside = (path: string): boolean =>
  path.startsWith('/') || path.includes('..');

const blank = (text: string): boolean => text.trim().length === 0;

const isRepository = (raw: string): boolean => {
  try {
    return Repository.of(raw).value === raw;
  } catch {
    return false;
  }
};

const isSecretName = (name: string): boolean => {
  try {
    return SecretName.of(name).value === name;
  } catch {
    return false;
  }
};

export const checkoutFoldersOf = (
  checkouts: readonly RunCheckout[],
): readonly string[] =>
  checkouts.flatMap((each) =>
    each.path !== undefined && !blank(each.path) ? [each.path] : [],
  );

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const jsonCopied = (
  session: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> => {
  const copy: unknown = JSON.parse(JSON.stringify(session));
  return isRecord(copy) ? copy : {};
};

const setupCopied = (setup: RunHarnessSetup): RunHarnessSetup => ({
  files: setup.files.map(({ path, text }) => ({ path, text })),
  ...(setup.session ? { session: jsonCopied(setup.session) } : {}),
  mcpServers: setup.mcpServers.map((server) => ({
    name: server.name,
    command: server.command,
    args: [...server.args],
    env: server.env.map(({ name, value }) => ({ name, value })),
  })),
  askKinds: [...setup.askKinds],
});

const askOf = ({ next, suggest, note }: RunAsk): RunAsk => ({
  next,
  ...(nonEmpty(suggest) ? { suggest } : {}),
  ...(nonEmpty(note) ? { note } : {}),
});

const copied = (parts: RunSpecParts): RunSpecParts => ({
  ...(parts.checkouts
    ? {
        checkouts: parts.checkouts.map((each) => ({
          remote: each.remote,
          ...(each.repository !== undefined
            ? { repository: each.repository }
            : {}),
          ...(each.path !== undefined ? { path: each.path } : {}),
          ...(each.branch !== undefined ? { branch: each.branch } : {}),
          ...(each.base !== undefined ? { base: each.base } : {}),
          ...(each.ref !== undefined ? { ref: each.ref } : {}),
          ...(each.diffOf !== undefined ? { diffOf: each.diffOf } : {}),
          ...(each.setup !== undefined ? { setup: each.setup } : {}),
        })),
      }
    : {}),
  command: {
    executable: parts.command.executable,
    args: [...parts.command.args],
    ...(parts.command.protocol ? { protocol: parts.command.protocol } : {}),
    ...(parts.command.env ? { env: { ...parts.command.env } } : {}),
    ...(parts.command.sessionOptions !== undefined &&
    parts.command.sessionOptions.length > 0
      ? {
          sessionOptions: parts.command.sessionOptions.map(
            ({ id, value, optional }) => ({
              id,
              value,
              ...(optional ? { optional: true } : {}),
            }),
          ),
        }
      : {}),
    ...(parts.command.priceProbe !== undefined &&
    parts.command.priceProbe.length > 0
      ? { priceProbe: [...parts.command.priceProbe] }
      : {}),
  },
  briefing: parts.briefing,
  ...(parts.hookBriefing !== undefined
    ? { hookBriefing: HookBriefing.rehydrate(parts.hookBriefing).parts }
    : {}),
  handover: {
    options: [...parts.handover.options],
    ...(parts.handover.resumeOptions !== undefined &&
    parts.handover.resumeOptions.length > 0
      ? { resumeOptions: [...parts.handover.resumeOptions] }
      : {}),
    noteLimit: parts.handover.noteLimit,
    ...(parts.handover.owesPullRequest ? { owesPullRequest: true } : {}),
  },
  resume: {
    ...(parts.resume.sessionId !== undefined
      ? { sessionId: parts.resume.sessionId }
      : {}),
    ...(parts.resume.resumeSession ? { resumeSession: true } : {}),
    ...(nonEmpty(parts.resume.followUp)
      ? { followUp: parts.resume.followUp }
      : {}),
    ...(parts.resume.asked ? { asked: askOf(parts.resume.asked) } : {}),
  },
  ...(parts.skills
    ? { skills: parts.skills.map(({ path, text }) => ({ path, text })) }
    : {}),
  ...(parts.skillHomes !== undefined && parts.skillHomes.length > 0
    ? { skillHomes: [...parts.skillHomes] }
    : {}),
  ...(parts.manifest
    ? {
        manifest: parts.manifest.map((each) => ({
          name: each.name,
          description: each.description,
          inputs: each.inputs.map((input) => ({
            name: input.name,
            schema: structuredClone(input.schema),
            ...(input.description !== undefined
              ? { description: input.description }
              : {}),
            required: input.required,
            defaulted: input.defaulted,
            stdin: input.stdin,
          })),
          approval: each.approval ? { because: each.approval.because } : null,
          ...(each.integration !== undefined
            ? { integration: each.integration }
            : {}),
          ...(each.output !== undefined
            ? { output: structuredClone(each.output) }
            : {}),
          ...(each.readOnly ? { readOnly: true as const } : {}),
          ...(each.standIn ? { standIn: true as const } : {}),
        })),
      }
    : {}),
  ...(parts.changedTools
    ? {
        changedTools: {
          added: [...parts.changedTools.added],
          removed: [...parts.changedTools.removed],
        },
      }
    : {}),
  ...(parts.catalog ? { catalog: [...parts.catalog] } : {}),
  ...(parts.attachments
    ? { attachments: parts.attachments.map(({ id, path }) => ({ id, path })) }
    : {}),
  ...(parts.diffs === undefined ? {} : { diffs: parts.diffs }),
  ...(parts.check !== undefined ? { check: parts.check } : {}),
  ...(parts.startingPoint ? { startingPoint: true } : {}),
  ...(parts.harnessSetup
    ? { harnessSetup: setupCopied(parts.harnessSetup) }
    : {}),
  ...(parts.settingFiles !== undefined && parts.settingFiles.length > 0
    ? { settingFiles: [...parts.settingFiles] }
    : {}),
  ...(parts.injectedSecrets !== undefined && parts.injectedSecrets.length > 0
    ? { injectedSecrets: [...parts.injectedSecrets] }
    : {}),
  ...(parts.sandboxEnv !== undefined && parts.sandboxEnv.length > 0
    ? {
        sandboxEnv: parts.sandboxEnv.map(({ variable, secret }) => ({
          variable,
          secret,
        })),
      }
    : {}),
  ...(parts.harnessKeys !== undefined && parts.harnessKeys.length > 0
    ? { harnessKeys: [...parts.harnessKeys] }
    : {}),
  ...(parts.agentCommands !== undefined && parts.agentCommands.length > 0
    ? { agentCommands: [...parts.agentCommands] }
    : {}),
});

// The one tool a runner answers itself in a replay, calling no one: the built-in pull-request tool (the runner's protocol.PullRequestTool). A stand-in on any other tool calls Spotlight like any tool.
const RUNNER_STANDS_IN_FOR = 'pull-request';

const answeredByTheRunner = (tool: RunToolManifest): boolean =>
  tool.standIn === true && tool.name === RUNNER_STANDS_IN_FOR;

export const actsBeyondItselfIn = (parts: RunSpecParts): string | null => {
  if ((parts.injectedSecrets?.length ?? 0) > 0) {
    return 'has egress inject secrets';
  }

  if ((parts.sandboxEnv?.length ?? 0) > 0) {
    return 'puts secrets in its sandbox';
  }

  if (
    (parts.manifest ?? []).some(
      (each) =>
        !answeredByTheRunner(each) &&
        (!each.readOnly || each.integration === undefined),
    )
  ) {
    return 'enables tools that can change data';
  }

  if ((parts.catalog?.length ?? 0) > 0) {
    return 'pins catalog tools';
  }

  if ((parts.harnessSetup?.mcpServers.length ?? 0) > 0) {
    return 'starts MCP servers';
  }

  if (nonEmpty(parts.resume.sessionId) || parts.resume.resumeSession) {
    return 'carries on a conversation';
  }

  if (parts.startingPoint) {
    return 'reports where it started';
  }

  return null;
};

const samePart = (a: unknown, b: unknown): boolean => {
  if (a === b) {
    return true;
  }

  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) {
    return false;
  }

  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((each, index) => samePart(each, b[index]))
    );
  }

  const left: [string, unknown][] = Object.entries(a);
  const right = new Map<string, unknown>(Object.entries(b));

  return (
    left.length === right.size &&
    left.every(
      ([key, value]) => right.has(key) && samePart(value, right.get(key)),
    )
  );
};

export class RunSpec {
  private constructor(private readonly parts: RunSpecParts) {}

  static of(parts: RunSpecParts): RunSpec {
    if (blank(parts.briefing)) {
      throw new InvalidRunSpecError('must say what the work is');
    }
    if (blank(parts.command.executable)) {
      throw new InvalidRunSpecError('must name something to run');
    }
    if (
      parts.command.sessionOptions?.some(
        (option) => blank(option.id) || blank(option.value),
      )
    ) {
      throw new InvalidRunSpecError(
        'must name each harness session option and its value',
      );
    }
    if (
      !Number.isInteger(parts.handover.noteLimit) ||
      parts.handover.noteLimit < 0
    ) {
      throw new InvalidRunSpecError('must say how long a note may be');
    }

    for (const checkout of parts.checkouts ?? []) {
      if (blank(checkout.remote)) {
        throw new InvalidRunSpecError('must say where a checkout comes from');
      }
      if (
        checkout.repository !== undefined &&
        !isRepository(checkout.repository)
      ) {
        throw new InvalidRunSpecError(
          'must name the repository of a checkout as owner/name',
        );
      }
      if (checkout.path !== undefined && outside(checkout.path)) {
        throw new InvalidRunSpecError(
          'must put a checkout in the working copy',
        );
      }
    }

    for (const skill of parts.skills ?? []) {
      if (!skill.path || outside(skill.path)) {
        throw new InvalidRunSpecError('must put a skill in the working copy');
      }
    }

    for (const home of parts.skillHomes ?? []) {
      if (!home || outside(home)) {
        throw new InvalidRunSpecError('must put skills in the working copy');
      }
    }

    for (const file of parts.harnessSetup?.files ?? []) {
      if (!file.path || outside(file.path)) {
        throw new InvalidRunSpecError(
          'must put a harness setting in the state directory',
        );
      }
    }

    for (const path of parts.settingFiles ?? []) {
      if (!path || outside(path)) {
        throw new InvalidRunSpecError(
          'must put a harness setting in the state directory',
        );
      }
    }

    for (const secret of parts.injectedSecrets ?? []) {
      if (!isSecretName(secret)) {
        throw new InvalidRunSpecError(
          'must name each secret that egress injects for it',
        );
      }
    }

    for (const [at, { variable, secret }] of (
      parts.sandboxEnv ?? []
    ).entries()) {
      if (!isEnvironmentVariableName(variable) || !isSecretName(secret)) {
        throw new InvalidRunSpecError(
          'must name each environment variable and the secret it holds',
        );
      }

      if (isRunnerVariable(variable)) {
        throw new InvalidRunSpecError(
          `must not put a secret in ${variable}, which the runner sets in every sandbox`,
        );
      }

      if (Object.keys(parts.command.env ?? {}).includes(variable)) {
        throw new InvalidRunSpecError(
          `must not put a secret in ${variable}, which the harness command sets`,
        );
      }

      if (
        (parts.sandboxEnv ?? [])
          .slice(0, at)
          .some((each) => each.variable === variable)
      ) {
        throw new InvalidRunSpecError(
          `must set environment variable ${variable} once`,
        );
      }
    }

    for (const path of parts.agentCommands ?? []) {
      if (!AgentCommand.isWellFormed(path)) {
        throw new InvalidRunSpecError(
          `must name each agent command its briefing needs by its words, as in maintenance check, not "${path}"`,
        );
      }
    }

    for (const key of parts.harnessKeys ?? []) {
      if (!isSecretName(key)) {
        throw new InvalidRunSpecError(
          'must name each harness key that egress injects for it',
        );
      }
    }

    for (const attachment of parts.attachments ?? []) {
      if (!attachment.path || outside(attachment.path)) {
        throw new InvalidRunSpecError(
          'must put an attachment in the working copy',
        );
      }
    }

    if (parts.check !== undefined && blank(parts.check)) {
      throw new InvalidRunSpecError('must say what checks its change');
    }

    const changed = parts.changedTools;

    if (
      changed &&
      (changed.added.length + changed.removed.length === 0 ||
        changed.added.some(
          (name) =>
            changed.removed.includes(name) ||
            !(parts.manifest ?? []).some((each) => each.name === name),
        ) ||
        changed.removed.some((name) =>
          (parts.manifest ?? []).some((each) => each.name === name),
        ))
    ) {
      throw new InvalidRunSpecError(
        'must list as changed only the tools it gained or lost',
      );
    }

    return new RunSpec(copied(parts));
  }

  get briefing(): string {
    return this.parts.briefing;
  }

  get hookBriefing(): HookBriefing | null {
    return this.parts.hookBriefing === undefined
      ? null
      : HookBriefing.rehydrate(this.parts.hookBriefing);
  }

  withHookBriefing(
    attempt: number,
    sections: readonly BriefingSection[],
    skipped: readonly SkippedHook[] | null,
  ): RunSpec {
    const briefing = HookBriefing.of(attempt, sections, skipped);
    const current = this.hookBriefing;

    if (
      briefing === null
        ? current === null
        : current !== null && briefing.equals(current)
    ) {
      return this;
    }

    const { hookBriefing: _, ...parts } = this.parts;

    return RunSpec.of(
      briefing === null ? parts : { ...parts, hookBriefing: briefing.parts },
    );
  }

  get claimed(): RunSpecParts {
    const { hookBriefing, ...parts } = copied(this.parts);

    return {
      ...parts,
      briefing: [
        parts.briefing.trimEnd(),
        hookBriefing === undefined
          ? ''
          : HookBriefing.rehydrate(hookBriefing).text,
      ]
        .filter((each) => each !== '')
        .join('\n\n'),
    };
  }

  enables(tool: Tool): boolean {
    return (this.parts.manifest ?? []).some((each) => each.name === tool.value);
  }

  pinned(tool: Tool): Tool | null {
    return (
      (this.parts.catalog ?? [])
        .map((each) => Tool.of(each))
        .find((each) => each.called === tool.called) ?? null
    );
  }

  get continuesASession(): boolean {
    return Boolean(this.parts.resume.sessionId);
  }

  get resumesSession(): boolean {
    return this.parts.resume.resumeSession === true;
  }

  resumingIn(session: HarnessSession | null, asked: RunAsk | null): RunSpec {
    return new RunSpec(
      copied({
        ...this.parts,
        resume: {
          ...(session
            ? { sessionId: session.value }
            : this.parts.resume.sessionId !== undefined
              ? { sessionId: this.parts.resume.sessionId }
              : {}),
          resumeSession: true,
          ...(nonEmpty(this.parts.resume.followUp)
            ? { followUp: this.parts.resume.followUp }
            : {}),
          ...(asked ? { asked: askOf(asked) } : {}),
        },
      }),
    );
  }

  get owesPullRequest(): boolean {
    return this.parts.handover.owesPullRequest === true;
  }

  withPullRequestOpened(): RunSpec {
    if (!this.owesPullRequest) {
      return this;
    }

    const { owesPullRequest: _, ...handover } = this.parts.handover;

    return RunSpec.of({ ...this.parts, handover });
  }

  join(checkouts: readonly RunCheckout[]): RunSpec {
    const folders = new Set(this.checkoutFolders);
    const joining = checkouts.filter((each) => {
      if (
        each.path === undefined ||
        blank(each.path) ||
        folders.has(each.path)
      ) {
        return false;
      }
      folders.add(each.path);
      return true;
    });

    return joining.length === 0
      ? this
      : RunSpec.of({
          ...this.parts,
          checkouts: [...(this.parts.checkouts ?? []), ...joining],
        });
  }

  withToolChange({ removed, added }: RunToolChange): RunSpec {
    const manifest = this.parts.manifest ?? [];
    const lost = manifest.filter(
      (each) =>
        removed.some((tool) => tool.called === each.name) &&
        !added.some((other) => other.name === each.name),
    );
    const kept = manifest.filter((each) => !lost.includes(each));
    const gained = added.filter(
      (each, at) =>
        !kept.some((other) => other.name === each.name) &&
        added.findIndex((other) => other.name === each.name) === at,
    );
    const { changedTools, ...rest } = this.parts;

    if (gained.length === 0 && lost.length === 0 && !changedTools) {
      return this;
    }

    return RunSpec.of({
      ...rest,
      manifest: [...kept, ...gained],
      ...(gained.length > 0 || lost.length > 0
        ? {
            changedTools: {
              added: gained.map((each) => each.name),
              removed: lost.map((each) => each.name),
            },
          }
        : {}),
    });
  }

  serves({ removed, added }: RunToolChange): boolean {
    const names = (this.parts.manifest ?? []).map((each) => each.name);

    return (
      added.every((each) => names.includes(each.name)) &&
      removed.every(
        (tool) =>
          !names.includes(tool.called) ||
          added.some((each) => each.name === tool.called),
      )
    );
  }

  /** The harness keys the workspace holds now, in place of those it wore: a stand-in for each, and no stand-in left for a key the workspace no longer holds (R11-P2-129). */
  wearingHarnessKeys(keys: readonly SecretName[]): RunSpec {
    const worn = this.harnessKeys;

    if (
      worn.length === keys.length &&
      worn.every((each, at) => each.value === keys[at]?.value)
    ) {
      return this;
    }

    const env = Object.fromEntries(
      Object.entries(this.parts.command.env ?? {}).filter(
        ([name, value]) =>
          !worn.some((key) => key.value === name && key.standIn === value),
      ),
    );

    return RunSpec.of({
      ...this.parts,
      command: {
        ...this.parts.command,
        env: {
          ...env,
          ...Object.fromEntries(keys.map((key) => [key.value, key.standIn])),
        },
      },
      harnessKeys: keys.map((key) => key.value),
    });
  }

  get harnessKeys(): readonly SecretName[] {
    return (this.parts.harnessKeys ?? []).map((each) => SecretName.of(each));
  }

  get injectedSecrets(): readonly SecretName[] {
    return distinct(
      [
        ...(this.parts.injectedSecrets ?? []),
        ...(this.parts.harnessKeys ?? []),
      ].map((each) => SecretName.of(each)),
    );
  }

  /** It uses secrets: egress injects them, or its sandbox gets their real values. */
  get usesSecrets(): boolean {
    return this.injectedSecrets.length > 0 || this.sandboxEnv.length > 0;
  }

  get sandboxEnv(): readonly RunSandboxVariable[] {
    return this.parts.sandboxEnv ?? [];
  }

  get reportsStartingPoint(): boolean {
    return this.parts.startingPoint === true;
  }

  get check(): string | null {
    return this.parts.check ?? null;
  }

  get checkoutSetups(): ReadonlyMap<string, string> {
    return new Map(
      (this.parts.checkouts ?? []).flatMap((each) =>
        each.path !== undefined && each.setup !== undefined
          ? [[each.path, each.setup]]
          : [],
      ),
    );
  }

  get warmCheckouts(): readonly WarmCheckout[] | null {
    const checkouts = this.parts.checkouts ?? [];
    const placed = checkouts.flatMap(({ path, setup, repository }) =>
      path === undefined || repository === undefined
        ? []
        : [
            {
              path,
              setup: setup ?? null,
              repository: Repository.of(repository),
            },
          ],
    );

    return placed.length === checkouts.length ? placed : null;
  }

  get checkoutFolders(): readonly string[] {
    return checkoutFoldersOf(this.parts.checkouts ?? []);
  }

  get value(): RunSpecParts {
    return copied(this.parts);
  }

  equals(other: RunSpec): boolean {
    return samePart(this.parts, other.parts);
  }
}
