import type { RunToolChangeShape } from '@runs/application/contracts/run-spec.contract';
import { InvalidRunSpecError } from '@runs/domain/exceptions/invalid-run-spec.error';
import type { HookBriefingParts } from '@runs/domain/value-objects/run-briefing.vo';
import {
  type RunAttachment,
  type RunChangedTools,
  type RunCheckout,
  isHarnessProtocol,
  type RunCommand,
  type RunFile,
  type RunHarnessSetup,
  type RunMcpServer,
  type RunAsk,
  type RunResume,
  type RunSandboxVariable,
  type RunToolChange,
  RunSpec,
  type RunToolApproval,
  type RunToolInput,
  type RunToolManifest,
  type SessionOption,
} from '@runs/domain/value-objects/run-spec.vo';
import { isJsonObject, isJsonValue } from '@shared-kernel/domain/json-value';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';

type Json = Record<string, unknown>;

const UNORDERABLE = [
  'restore',
  'extensions',
  'injectedSecrets',
  'sandboxEnv',
  'harnessKeys',
  'hookBriefing',
] as const;

export interface OrderedSpec {
  readonly spec: RunSpec;
  readonly key: string | null;
}

const unreadable = (what: string): never => {
  throw new InvalidRunSpecError(`must describe ${what}`);
};

const isJson = (raw: unknown): raw is Json =>
  typeof raw === 'object' && raw !== null && !Array.isArray(raw);

const objectAt = (raw: unknown, what: string): Json =>
  isJson(raw) ? raw : unreadable(what);

const stringAt = (raw: unknown, what: string): string =>
  typeof raw === 'string' ? raw : unreadable(what);

const optionalStringAt = (raw: unknown, what: string): string | undefined =>
  raw === undefined ? undefined : stringAt(raw, what);

const booleanAt = (raw: unknown, what: string): boolean =>
  typeof raw === 'boolean' ? raw : unreadable(what);

const numberAt = (raw: unknown, what: string): number =>
  typeof raw === 'number' ? raw : unreadable(what);

export const listAt = <T>(
  raw: unknown,
  what: string,
  each: (item: unknown) => T,
): T[] => (Array.isArray(raw) ? raw.map(each) : unreadable(what));

const optionalListAt = <T>(
  raw: unknown,
  what: string,
  each: (item: unknown) => T,
): T[] | undefined => (raw === undefined ? undefined : listAt(raw, what, each));

export const checkoutOf = (raw: unknown): RunCheckout => {
  const input = objectAt(raw, 'its checkouts');
  const repository = optionalStringAt(
    input.repository,
    'which repository a checkout is of',
  );
  const path = optionalStringAt(input.path, 'where a checkout goes');
  const branch = optionalStringAt(input.branch, 'which branch to check out');
  const base = optionalStringAt(
    input.base,
    'which branch a new branch starts from',
  );
  const ref = optionalStringAt(input.ref, 'which ref to check out');
  const diffOf = optionalStringAt(input.diffOf, 'what its change stack diffs');
  const setup = optionalStringAt(input.setup, 'how its checkout is made ready');

  if (diffOf !== undefined && diffOf !== 'commits') {
    throw new InvalidRunSpecError(
      'must diff a checkout by its commits or its worktree',
    );
  }

  return {
    remote: stringAt(input.remote, 'where a checkout comes from'),
    ...(repository !== undefined ? { repository } : {}),
    ...(path !== undefined ? { path } : {}),
    ...(branch !== undefined ? { branch } : {}),
    ...(base !== undefined ? { base } : {}),
    ...(ref !== undefined ? { ref } : {}),
    ...(diffOf !== undefined ? { diffOf } : {}),
    ...(setup !== undefined ? { setup } : {}),
  };
};

const commandOf = (raw: unknown): RunCommand => {
  const input = objectAt(raw, 'what to run');
  const env =
    input.env === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(objectAt(input.env, 'the environment')).map(
            ([name, value]) => [name, stringAt(value, 'the environment')],
          ),
        );

  return {
    executable: stringAt(input.executable, 'what to run'),
    args: listAt(input.args, 'what to run with', (arg) =>
      stringAt(arg, 'what to run with'),
    ),
    ...(input.protocol === undefined
      ? {}
      : {
          protocol: isHarnessProtocol(input.protocol)
            ? input.protocol
            : unreadable('which protocol the harness speaks'),
        }),
    ...(env ? { env } : {}),
    ...(input.sessionOptions === undefined
      ? {}
      : {
          sessionOptions: listAt(
            input.sessionOptions,
            'the session options',
            sessionOptionOf,
          ),
        }),
    ...(input.priceProbe === undefined
      ? {}
      : {
          priceProbe: listAt(input.priceProbe, 'the price probe', (part) =>
            stringAt(part, 'the price probe'),
          ),
        }),
  };
};

const sessionOptionOf = (raw: unknown): SessionOption => {
  const input = objectAt(raw, 'a session option');

  return {
    id: stringAt(input.id, 'a session option'),
    value: stringAt(input.value, 'a session option'),
    ...(input.optional === undefined
      ? {}
      : { optional: booleanAt(input.optional, 'a session option') }),
  };
};

const inputSchemaOf = (raw: unknown): RunToolInput['schema'] =>
  isJsonObject(raw) && isJsonValue(raw)
    ? raw
    : unreadable('the shape a tool input takes');

const toolInputOf = (raw: unknown): RunToolInput => {
  const input = objectAt(raw, 'what a tool takes');
  const description = optionalStringAt(input.description, 'what a tool takes');

  return {
    name: stringAt(input.name, 'what a tool takes'),
    schema: inputSchemaOf(input.schema),
    ...(description !== undefined ? { description } : {}),
    required: booleanAt(input.required, 'what a tool takes'),
    defaulted: booleanAt(input.defaulted, 'what a tool takes'),
    stdin: booleanAt(input.stdin, 'what a tool takes'),
  };
};

const toolApprovalOf = (raw: unknown): RunToolApproval | null =>
  raw === null
    ? null
    : {
        because: stringAt(
          objectAt(raw, 'why a tool waits for a person').because,
          'why a tool waits for a person',
        ),
      };

const toolOutputOf = (raw: unknown): RunToolInput['schema'] =>
  isJsonObject(raw) && isJsonValue(raw)
    ? raw
    : unreadable('what a tool answered before');

const toolOf = (raw: unknown): RunToolManifest => {
  const input = objectAt(raw, 'its tools');
  const integration = optionalStringAt(
    input.integration,
    'the integration a tool comes from',
  );

  return {
    name: stringAt(input.name, 'its tools'),
    description: stringAt(input.description, 'its tools'),
    inputs: listAt(input.inputs, 'what a tool takes', toolInputOf),
    approval: toolApprovalOf(input.approval),
    ...(integration !== undefined ? { integration } : {}),
    ...(input.output !== undefined
      ? { output: toolOutputOf(input.output) }
      : {}),
    ...(input.readOnly === true ? { readOnly: true as const } : {}),
    ...(input.standIn === true ? { standIn: true as const } : {}),
  };
};

const fileOf =
  (where: string) =>
  (raw: unknown): RunFile => {
    const input = objectAt(raw, where);

    return {
      path: stringAt(input.path, where),
      text: stringAt(input.text, where),
    };
  };

const attachmentOf = (raw: unknown): RunAttachment => {
  const input = objectAt(raw, 'its attachments');

  return {
    id: stringAt(input.id, 'its attachments'),
    path: stringAt(input.path, 'its attachments'),
  };
};

const HOOK_BRIEFING = 'what hooks added to its briefing';

const hookBriefingOf = (raw: unknown): HookBriefingParts => {
  const input = objectAt(raw, HOOK_BRIEFING);

  return {
    attempt: numberAt(input.attempt, HOOK_BRIEFING),
    sections: listAt(input.sections, HOOK_BRIEFING, (each) => {
      const section = objectAt(each, HOOK_BRIEFING);

      return {
        hook: stringAt(section.hook, HOOK_BRIEFING),
        text: stringAt(section.text, HOOK_BRIEFING),
      };
    }),
    leftOut: listAt(input.leftOut, HOOK_BRIEFING, (each) =>
      stringAt(each, HOOK_BRIEFING),
    ),
    skipped:
      input.skipped === null
        ? null
        : listAt(input.skipped, HOOK_BRIEFING, (each) => {
            const skip = objectAt(each, HOOK_BRIEFING);

            return {
              hook: stringAt(skip.hook, HOOK_BRIEFING),
              because: stringAt(skip.because, HOOK_BRIEFING),
            };
          }),
  };
};

const sandboxVariableOf = (raw: unknown): RunSandboxVariable => {
  const input = objectAt(raw, 'the secrets in its sandbox');

  return {
    variable: stringAt(input.variable, 'the secrets in its sandbox'),
    secret: stringAt(input.secret, 'the secrets in its sandbox'),
  };
};

const mcpServerOf = (raw: unknown): RunMcpServer => {
  const input = objectAt(raw, 'its MCP servers');

  return {
    name: stringAt(input.name, 'its MCP servers'),
    command: stringAt(input.command, 'its MCP servers'),
    args: listAt(input.args, 'its MCP servers', (arg) =>
      stringAt(arg, 'its MCP servers'),
    ),
    env: listAt(input.env, 'its MCP servers', (each) => {
      const variable = objectAt(each, 'its MCP servers');

      return {
        name: stringAt(variable.name, 'its MCP servers'),
        value: stringAt(variable.value, 'its MCP servers'),
      };
    }),
  };
};

const harnessSetupOf = (raw: unknown): RunHarnessSetup => {
  const input = objectAt(raw, 'how its harness is set up');

  return {
    files: listAt(
      input.files,
      'how its harness is set up',
      fileOf('how its harness is set up'),
    ),
    ...(input.session === undefined
      ? {}
      : { session: objectAt(input.session, 'how its harness is set up') }),
    mcpServers: listAt(input.mcpServers, 'its MCP servers', mcpServerOf),
    askKinds: listAt(
      input.askKinds,
      'which permissions its harness asks a person about',
      (each) =>
        stringAt(each, 'which permissions its harness asks a person about'),
    ),
  };
};

const parsedResume = (raw: unknown): RunResume => {
  const input = objectAt(raw, 'where to carry on');
  const sessionId = optionalStringAt(
    input.sessionId,
    'which conversation to carry on',
  );

  const resumeSession =
    input.resumeSession === undefined
      ? false
      : booleanAt(
          input.resumeSession,
          'whether it takes up a paused conversation',
        );

  const followUp = optionalStringAt(
    input.followUp,
    'what a carried-on conversation hears',
  );

  return {
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(resumeSession ? { resumeSession } : {}),
    ...(nonEmpty(followUp) ? { followUp } : {}),
    ...(input.asked === undefined ? {} : { asked: askedOf(input.asked) }),
  };
};

const askedOf = (raw: unknown): RunAsk => {
  const input = objectAt(raw, 'the hand-over a person answered');
  const suggest = optionalStringAt(
    input.suggest,
    'what the answered hand-over suggested',
  );

  const note = optionalStringAt(
    input.note,
    'what the answered hand-over asked',
  );

  return {
    next: stringAt(input.next, 'where the answered hand-over went'),
    ...(nonEmpty(suggest) ? { suggest } : {}),
    ...(nonEmpty(note) ? { note } : {}),
  };
};

const handoverOf = (raw: unknown) => {
  const input = objectAt(raw, 'what may be handed over to');
  const resumeOptions = optionalListAt(
    input.resumeOptions,
    'what the line may resume at',
    (each) => stringAt(each, 'what the line may resume at'),
  );

  return {
    options: listAt(input.options, 'what may be handed over to', (each) =>
      stringAt(each, 'what may be handed over to'),
    ),
    ...(resumeOptions ? { resumeOptions } : {}),
    noteLimit: numberAt(input.noteLimit, 'how long a note may be'),
    ...(input.owesPullRequest !== undefined &&
    booleanAt(input.owesPullRequest, 'whether done waits on a pull request')
      ? { owesPullRequest: true }
      : {}),
  };
};

const changedToolsOf = (raw: unknown): RunChangedTools => {
  const changed = objectAt(raw, 'the tools it gained or lost');
  const names = (value: unknown, what: string): string[] =>
    listAt(value, what, (each) => stringAt(each, what));

  return {
    added: names(changed.added, 'the tools it gained'),
    removed: names(changed.removed, 'the tools it lost'),
  };
};

const read = (raw: unknown): RunSpec => {
  const input = objectAt(raw, 'the run');
  const checkouts = optionalListAt(
    input.checkouts,
    'its checkouts',
    checkoutOf,
  );
  const skills = optionalListAt(
    input.skills,
    'its skills',
    fileOf('its skills'),
  );
  const skillHomes = optionalListAt(
    input.skillHomes,
    'where skills are stored',
    (each) => stringAt(each, 'where skills are stored'),
  );
  const hookBriefing =
    input.hookBriefing === undefined
      ? undefined
      : hookBriefingOf(input.hookBriefing);
  const manifest = optionalListAt(input.manifest, 'its tools', toolOf);
  const changedTools =
    input.changedTools === undefined
      ? undefined
      : changedToolsOf(input.changedTools);
  const catalog = optionalListAt(input.catalog, 'its catalog tools', (each) =>
    stringAt(each, 'its catalog tools'),
  );
  const attachments = optionalListAt(
    input.attachments,
    'its attachments',
    attachmentOf,
  );

  const injectedSecrets = optionalListAt(
    input.injectedSecrets,
    'the secrets that egress injects for it',
    (each) => stringAt(each, 'the secrets that egress injects for it'),
  );

  const sandboxEnv = optionalListAt(
    input.sandboxEnv,
    'the secrets in its sandbox',
    sandboxVariableOf,
  );

  const harnessKeys = optionalListAt(
    input.harnessKeys,
    'the harness keys that egress injects for it',
    (each) => stringAt(each, 'the harness keys that egress injects for it'),
  );

  const settingFiles = optionalListAt(
    input.settingFiles,
    'where its harness stores settings',
    (each) => stringAt(each, 'where its harness stores settings'),
  );

  const agentCommands = optionalListAt(
    input.agentCommands,
    'the agent commands its briefing has the agent run',
    (each) =>
      stringAt(each, 'the agent commands its briefing has the agent run'),
  );

  const diffs = input.diffs;
  const check = optionalStringAt(input.check, 'what checks its change');
  const startingPoint = input.startingPoint;
  const harnessSetup =
    input.harnessSetup === undefined
      ? undefined
      : harnessSetupOf(input.harnessSetup);

  return RunSpec.of({
    ...(checkouts ? { checkouts } : {}),
    command: commandOf(input.command),
    briefing: stringAt(input.briefing, 'what the work is'),
    ...(hookBriefing ? { hookBriefing } : {}),
    handover: handoverOf(input.handover),
    resume: parsedResume(input.resume),
    ...(skills ? { skills } : {}),
    ...(skillHomes ? { skillHomes } : {}),
    ...(manifest ? { manifest } : {}),
    ...(changedTools ? { changedTools } : {}),
    ...(catalog ? { catalog } : {}),
    ...(attachments ? { attachments } : {}),
    ...(diffs === undefined
      ? {}
      : {
          diffs: booleanAt(diffs, 'whether it reports the diff it leaves'),
        }),
    ...(check === undefined ? {} : { check }),
    ...(startingPoint === undefined
      ? {}
      : {
          startingPoint: booleanAt(
            startingPoint,
            'whether it reports where it started',
          ),
        }),
    ...(harnessSetup ? { harnessSetup } : {}),
    ...(settingFiles ? { settingFiles } : {}),
    ...(injectedSecrets ? { injectedSecrets } : {}),
    ...(sandboxEnv ? { sandboxEnv } : {}),
    ...(harnessKeys ? { harnessKeys } : {}),
    ...(agentCommands ? { agentCommands } : {}),
  });
};

export const RunSpecMapper = {
  ordered(raw: unknown, command: RunCommand): OrderedSpec {
    const input = objectAt(raw, 'the run');
    const handover = isJson(input.handover) ? input.handover : undefined;
    const resume = isJson(input.resume) ? input.resume : undefined;
    const ignored = UNORDERABLE.filter((field) => input[field] !== undefined);

    if (ignored.length > 0) {
      throw new InvalidRunSpecError(
        `must not ask for ${ignored.join(', ')}, which only Spotlight orders`,
      );
    }

    const key = optionalStringAt(resume?.key, 'where to carry on');

    return {
      spec: read({
        checkouts: input.checkouts,
        command,
        briefing: input.briefing ?? '',
        handover: {
          options: handover?.options ?? [],
          noteLimit: handover?.noteLimit ?? 0,
        },
        resume: { sessionId: resume?.sessionId },
      }),
      key: key !== undefined && key.trim() !== '' ? key.trim() : null,
    };
  },

  received(raw: unknown): RunSpec {
    return read(raw);
  },

  toolChange(raw: RunToolChangeShape): RunToolChange {
    return {
      removed: raw.removed.map((each) => Tool.of(each)),
      added: raw.added.map(toolOf),
    };
  },
};
