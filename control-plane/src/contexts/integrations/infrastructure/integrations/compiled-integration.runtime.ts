import { createHash } from 'node:crypto';

import type { WorkspaceOutboundScopePort } from '@identity/application/ports/workspace-outbound-scope.port';
import type { ToolCallInputs } from '@integrations/application/dto/declared-tool.dto';
import { EgressBlockedError } from '@integrations/application/errors/egress-blocked.error';
import { OAuth2ClientSecretRefusedError } from '@integrations/application/errors/oauth2-client-secret-refused.error';
import { OutboundLimitReachedError } from '@integrations/application/errors/outbound-limit-reached.error';
import { TokenHostNotAgreedError } from '@integrations/application/errors/token-host-not-agreed.error';
import { DeclaredToolMapper } from '@integrations/application/mappers/declared-tool.mapper';
import type { DefinedIntegration } from '@integrations/application/ports/defined-integrations.port';
import type {
  ActionResult,
  CallAuth,
  IntegrationRuntimePort,
  PostPayload,
  PollResult,
  PostResult,
  RefreshResult,
  ResolvedTool,
  ServiceError,
  ToolAnswer,
  ToolOutput,
} from '@integrations/application/ports/integration-runtime.port';
import type { LookupCalling } from '@integrations/application/ports/lookup-calls.port';
import type { NoticeFileReaderPort } from '@integrations/application/ports/notice-file-reader.port';
import type { OAuth2ClientsPort } from '@integrations/application/ports/oauth2-clients.port';
import type { OutboundLimitsPort } from '@integrations/application/ports/outbound-limits.port';
import type { TaskView } from '@integrations/application/ports/tasks-for-hooks.port';
import { answersTransiently } from '@integrations/domain/services/call-transience';
import {
  postsAgainWithoutUploads,
  readinessFailureAfter,
} from '@integrations/domain/services/notice-posting';
import type { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import {
  type BindingSubject,
  isAboutATask,
  type TaskBindingSubject,
} from '@integrations/domain/value-objects/binding.vo';
import type { ConnectionToken } from '@integrations/domain/value-objects/connection-token.vo';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { Integration } from '@integrations/domain/value-objects/integration.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import type { OfferedTools } from '@integrations/domain/value-objects/offered-tools.vo';
import type { RefreshToken } from '@integrations/domain/value-objects/refresh-token.vo';
import type { OperationCall } from '@integrations/domain/value-objects/spec-operation.vo';
import type { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import type { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import {
  attempted,
  MeteredCallFailure,
} from '@integrations/infrastructure/integrations/call-attempts';
import {
  calledFor,
  type Enriched,
  requestedFor,
  readEvents,
} from '@integrations/infrastructure/integrations/happenings';
import type {
  EventIR,
  OAuth2Endpoints,
  OnBindingIR,
  ReadableIntegration,
  ReadyIR,
  RequestIR,
  UploadsIR,
} from '@integrations/infrastructure/integrations/integration.compile';
import type {
  FoundTool,
  IntegrationReader,
} from '@integrations/infrastructure/integrations/integration.reader';
import { meteredFrom } from '@integrations/infrastructure/integrations/metered-usages';
import {
  authorizationServerOf,
  ownClientOf,
  type OAuth2Discovery,
} from '@integrations/infrastructure/integrations/oauth2-discovery';
import type { OAuth2Exchange } from '@integrations/infrastructure/integrations/oauth2-exchange';
import type {
  LookupVariable,
  SubjectVariable,
  ToolVariable,
} from '@integrations/infrastructure/integrations/scopes';
import {
  asJson,
  plainJson,
  textOf,
} from '@integrations/infrastructure/integrations/templating';
import {
  McpQuestionUnsupportedError,
  mcpFailureOf,
} from '@integrations/infrastructure/mcp/mcp-failures';
import { mcpOutput } from '@integrations/infrastructure/mcp/mcp-output';
import type { McpSessions } from '@integrations/infrastructure/mcp/mcp-sessions';
import { refreshingOnce } from '@integrations/infrastructure/mcp/refreshing-once';
import { ToolAskedMidCallError } from '@integrations/infrastructure/mcp/tool-asked-mid-call.error';
import type {
  HttpOutbound,
  OutboundResult,
  SentFile,
} from '@integrations/infrastructure/outbound/http-outbound';
import type { NetworkOutbound } from '@integrations/infrastructure/outbound/network-outbound';
import { operationRequest } from '@integrations/infrastructure/outbound/operation-request';
import {
  NO_TASK,
  taskBinding,
} from '@integrations/infrastructure/outbound/task-binding';
import {
  type CelVariables,
  sanitizedForCel,
} from '@platform/expressions/cel-variables';
import { EvaluationBudget } from '@platform/expressions/evaluation-budget';
import {
  evaluateText,
  textUnlessStopped,
  value,
} from '@platform/expressions/readings';
import { type Sleep, sleeping } from '@platform/time/sleep';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { startOf } from '@shared-kernel/domain/cut';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { TaskMark } from '@work/application/contracts/happenings.contract';

const MAX_OUTPUT_CHARS = 500;

const serviceErrorOf = (result: OutboundResult): ServiceError => ({
  status: result.status,
  output:
    result.undecided ??
    startOf(asJson(result.response ?? null), MAX_OUTPUT_CHARS),
});

const calledServerOf = (call: OperationCall): string | null =>
  call.kind === 'graphql'
    ? call.endpoint
    : call.kind === 'http'
      ? call.server
      : null;

type GivenBy<Subject extends BindingSubject> = Readonly<
  Record<SubjectVariable<Subject>, unknown>
>;

const bindingsOf = (payload: PostPayload): Bindings => {
  switch (payload.kind) {
    case 'task':
      return {
        task: taskBinding(payload.task),
        ask: payload.ask,
        said: payload.said,
      } satisfies GivenBy<'task'>;
    case 'inbox-request':
      return {
        task: taskBinding(payload.task),
        request: payload.request,
      } satisfies GivenBy<'inbox-request'>;
    case 'chat':
      return {
        chat: payload.chat,
        reply: payload.reply,
      } satisfies GivenBy<'chat'>;
    case 'notice':
      return { notice: payload.notice } satisfies GivenBy<'notice'>;
  }
};

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const upstreamErrorUsing = (
  tool: string,
  status: number,
  response: unknown,
): UpstreamError =>
  new UpstreamError(
    `using ${tool}`,
    `the integration answered ${status}: ${startOf(asJson(response ?? null), MAX_OUTPUT_CHARS)}`,
    status,
    answersTransiently(status),
  );

const fieldOf = (value: unknown, field: string): unknown =>
  typeof value === 'object' && value !== null && field in value
    ? Reflect.get(value, field)
    : undefined;

const graphqlErrorsOf = (response: unknown): readonly unknown[] | null => {
  const errors = fieldOf(response, 'errors');

  return Array.isArray(errors) && errors.length > 0 ? errors : null;
};

const dataOf = (response: unknown, field: string): unknown =>
  fieldOf(fieldOf(response, 'data'), field) ?? null;

const UNAUTHORIZED = 401;

const READY_EVERY_MS = 1_000;

type Bindings = Record<string, unknown>;

interface Uploads {
  readonly uploaded: readonly Record<string, unknown>[];
  readonly failed: ServiceError | null;
}

type Attempt =
  | { readonly kind: 'sent'; readonly sent: Sent }
  | {
      readonly kind: 'failed';
      readonly error: ServiceError;
      readonly answered: boolean;
    };

interface Sent {
  readonly result: OutboundResult;
  readonly bindings: Bindings;
}

const versionOf = (token: AccessToken | null): string =>
  token
    ? createHash('sha256').update(token.value).digest('hex').slice(0, 16)
    : 'none';

const failedUsing = (tool: string, server: string, error: unknown): Error =>
  error instanceof McpQuestionUnsupportedError
    ? new ToolAskedMidCallError(tool)
    : mcpFailureOf(`using ${tool}`, server, error);

type CallableTool = Omit<ResolvedTool, 'attempt'> & {
  readonly call: (
    inputs: ToolCallInputs,
    callAuth: CallAuth,
  ) => Promise<ToolAnswer>;
};

const unmetered = (output: ToolOutput): ToolAnswer => ({ output, usage: null });

interface ToolCaller {
  readonly teamId: TeamId;
  readonly given: Readonly<Record<string, unknown>>;
}

// The call may have taken effect, so it did not fail, and whoever made it should not make it again.
const unreadAnswer = (reason: string): string =>
  `The call was made and the service accepted it. Its answer could not be read, because the expression that reads it ${reason}. Do not make the call again only to see its answer.`;

const aboutATask = (
  payload: PostPayload,
): payload is Extract<PostPayload, { kind: TaskBindingSubject }> =>
  isAboutATask(payload.kind);

export class CompiledIntegrationRuntime implements IntegrationRuntimePort {
  readonly #read = new WeakMap<
    readonly DefinedIntegration[],
    readonly ReadableIntegration[]
  >();

  constructor(
    private readonly reader: IntegrationReader,
    private readonly outbound: HttpOutbound,
    private readonly clients: OAuth2ClientsPort,
    private readonly exchange: OAuth2Exchange,
    private readonly discovery: OAuth2Discovery,
    private readonly sessions: McpSessions,
    private readonly limits: OutboundLimitsPort,
    private readonly scope: WorkspaceOutboundScopePort,
    private readonly network: NetworkOutbound,
    private readonly files: NoticeFileReaderPort,
    private readonly sleep: Sleep = sleeping,
  ) {}

  integrations(
    definitions: readonly DefinedIntegration[],
  ): readonly Integration[] {
    return this.readable(definitions).map((each) => each.integration);
  }

  offered(definitions: readonly DefinedIntegration[]): readonly OfferedTools[] {
    return this.reader.offered(definitions);
  }

  async poll(
    definitions: readonly DefinedIntegration[],
    integration: Integration,
    cursor: string | null,
    handled: ReadonlySet<string>,
    callAuth: CallAuth,
    calling: LookupCalling,
  ): Promise<PollResult> {
    const readable = this.find(definitions, integration.key);
    const poll = readable?.poll;

    if (!readable || !poll) {
      return {
        kind: 'read',
        cursor,
        happenings: [],
        handled: [],
        unread: 0,
        notRead: [],
        unanswered: [],
        cursorUnanswered: false,
      };
    }

    const budget = new EvaluationBudget();

    const { result } = await this.sent(
      poll.request,
      { ...budget.asVariable, cursor: cursor ?? '' },
      callAuth,
    );

    if (!result.ok) {
      return { kind: 'failed', error: serviceErrorOf(result) };
    }

    const against = {
      ...budget.asVariable,
      body: budget.during(() => sanitizedForCel(result.response, 'body')),
      cursor: cursor ?? '',
    };
    // Read first, so that slow events do not leave the next poll without a cursor.
    const forCursor = EvaluationBudget.apart(against);
    const next = poll.cursor
      ? evaluateText(poll.cursor, forCursor.against)
      : cursor;
    const cursorUnanswered = !forCursor.budget.allAnswered;

    const read = await readEvents(
      poll.events,
      (happening) =>
        readable.integration.declares.find(
          (each) => each.happening.value === happening,
        ) ?? null,
      against,
      () => false,
      (event, per) => this.lookedUp(event, per, callAuth, calling),
      null,
      handled,
    );

    return {
      kind: 'read',
      cursor: cursorUnanswered ? cursor : next,
      ...read,
      cursorUnanswered,
      unanswered: budget.unanswered,
    };
  }

  private async lookedUp(
    event: EventIR,
    against: CelVariables,
    callAuth: CallAuth,
    calling: LookupCalling,
  ): Promise<Enriched> {
    const lookup = event.lookup;

    if (!lookup) {
      return against;
    }

    return lookup.kind === 'call'
      ? calledFor(lookup, against, calling)
      : requestedFor(lookup, against, calling, async () => {
          const { result } = await this.sent(lookup.request, against, callAuth);

          return result;
        });
  }

  async runSchedule(
    definitions: readonly DefinedIntegration[],
    integration: Integration,
    callAuth: CallAuth,
  ): Promise<ActionResult> {
    const readable = this.find(definitions, integration.key);
    const schedule = readable?.integration.schedule;
    const request = schedule
      ? readable.actions.get(schedule.action.name)
      : undefined;

    if (!request) {
      return { kind: 'nothing-to-do' };
    }

    const { result } = await this.sent(
      request,
      { ...new EvaluationBudget().asVariable },
      callAuth,
    );

    return result.ok
      ? { kind: 'done' }
      : { kind: 'failed', error: serviceErrorOf(result) };
  }

  async post(
    definitions: readonly DefinedIntegration[],
    integration: Integration,
    event: string,
    payload: PostPayload,
    callAuth: CallAuth,
  ): Promise<readonly PostResult[]> {
    const readable = this.find(definitions, integration.key);

    const results: PostResult[] = [];

    for (const binding of readable?.on ?? []) {
      if (readable && binding.event === event) {
        results.push(
          ...(await this.posted(readable, binding, payload, callAuth)),
        );
      }
    }

    return results;
  }

  private async posted(
    readable: ReadableIntegration,
    binding: OnBindingIR,
    payload: PostPayload,
    callAuth: CallAuth,
  ): Promise<readonly PostResult[]> {
    const action = readable.actions.get(binding.action);

    if (!action) {
      return [{ kind: 'unaddressed' }];
    }

    const against = {
      ...new EvaluationBudget().asVariable,
      ...bindingsOf(payload),
    };
    const target: Record<string, string> = {};

    for (const each of binding.to) {
      const { against: apart, budget } = EvaluationBudget.apart(against);
      const read = evaluateText(each.value, apart);
      const stopped = firstOf(budget.unanswered);

      // Without it, the notice could go somewhere else.
      if (stopped) {
        return [
          {
            kind: 'failed',
            error: {
              status: 0,
              output: `Nothing was posted, because the ${each.name} to post to ${stopped.reason}`,
            },
            target,
          },
        ];
      }

      if (read !== null) {
        target[each.name] = read;
      }
    }

    if (!target.channel && aboutATask(payload)) {
      const routed = binding.routes.get(payload.task.line.value);
      if (nonEmpty(routed)) {
        target.channel = routed;
      }
    }

    if (!target.channel && !target.thread) {
      return [{ kind: 'unaddressed' }];
    }

    const addressed = { ...against, target };
    const uploads = action.uploads
      ? await this.uploaded(action.uploads, addressed, payload, callAuth)
      : { uploaded: [], failed: null };
    const unsent: PostResult[] = uploads.failed
      ? [{ kind: 'failed', error: uploads.failed, target }]
      : [];

    const first = await this.attempted(
      action,
      { ...addressed, uploaded: uploads.uploaded },
      callAuth,
    );
    const answered = postsAgainWithoutUploads(first, uploads.uploaded.length)
      ? await this.attempted(action, { ...addressed, uploaded: [] }, callAuth)
      : first;
    const refused: PostResult[] =
      first.kind === 'failed' && answered !== first
        ? [{ kind: 'failed', error: first.error, target }]
        : [];

    if (answered.kind === 'failed') {
      return [
        ...unsent,
        ...refused,
        { kind: 'failed', error: answered.error, target },
      ];
    }

    const { result, bindings } = answered.sent;

    const beside = {
      ...bindings,
      response: result.response,
      capture: result.capture,
    };

    const marks: TaskMark[] = [];
    for (const mark of binding.mark) {
      const read = evaluateText(mark.value, beside);
      if (nonEmpty(read)) {
        marks.push({ kind: mark.kind.value, value: read });
      }
    }

    return [...unsent, ...refused, { kind: 'posted', marks }];
  }

  private async attempted(
    action: RequestIR,
    bindings: Bindings,
    callAuth: CallAuth,
  ): Promise<Attempt> {
    try {
      const sent = await this.sent(action, bindings, callAuth);

      return sent.result.ok
        ? { kind: 'sent', sent }
        : {
            kind: 'failed',
            error: serviceErrorOf(sent.result),
            // What may have been accepted is not posted again.
            answered: sent.result.undecided === undefined,
          };
    } catch (error) {
      return {
        kind: 'failed',
        error: { status: 0, output: reasonOf(error) },
        answered: false,
      };
    }
  }

  private async uploaded(
    uploads: UploadsIR,
    bindings: Bindings,
    payload: PostPayload,
    callAuth: CallAuth,
  ): Promise<Uploads> {
    const { against: apart, budget } = EvaluationBudget.apart(bindings);
    const listed = value(uploads.each, apart);
    const stopped = firstOf(budget.unanswered);

    if (stopped) {
      return {
        uploaded: [],
        failed: {
          status: 0,
          output: `The files were not sent, because the expression that lists them ${stopped.reason}`,
        },
      };
    }

    const files = payload.kind === 'task' ? payload.ask.attachments : [];
    const ids = new Set(
      (Array.isArray(listed) ? listed : []).map((item) => fieldOf(item, 'id')),
    );
    const chosen = files.filter((file) => ids.has(file.id));

    if (chosen.length === 0 || payload.kind !== 'task') {
      return { uploaded: [], failed: null };
    }

    const uploaded: Record<string, unknown>[] = [];

    try {
      for (const file of chosen) {
        const per = { ...bindings, file };
        const prepared = await this.sent(uploads.prepare, per, callAuth);

        if (!prepared.result.ok) {
          return { uploaded: [], failed: serviceErrorOf(prepared.result) };
        }

        const bytes = await this.files.open(payload.task.taskId.value, file.id);

        if (!bytes) {
          return {
            uploaded: [],
            failed: {
              status: 0,
              output: `the file ${file.name} is no longer on the task`,
            },
          };
        }

        const sent = await this.onBehalfOf(callAuth, () =>
          this.sentInScope(
            uploads.send,
            { ...per, prepared: prepared.result.capture },
            callAuth,
            { bytes, type: file.type },
          ),
        );

        if (!sent.result.ok) {
          return { uploaded: [], failed: serviceErrorOf(sent.result) };
        }

        uploaded.push({ ...file, prepared: prepared.result.capture });
      }

      if (uploads.complete) {
        const completed = await this.sent(
          uploads.complete,
          { ...bindings, uploaded },
          callAuth,
        );

        if (!completed.result.ok) {
          return { uploaded: [], failed: serviceErrorOf(completed.result) };
        }
      }

      const ready = uploads.ready;
      if (ready) {
        const unready = await Promise.all(
          uploaded.map((each) =>
            this.unready(
              ready,
              { ...bindings, file: each, prepared: each.prepared },
              callAuth,
            ),
          ),
        );
        const failed = unready.find((each) => each !== null);

        if (failed) {
          return { uploaded: [], failed };
        }
      }
    } catch (error) {
      return {
        uploaded: [],
        failed: { status: 0, output: reasonOf(error) },
      };
    }

    return { uploaded, failed: null };
  }

  private async unready(
    ready: ReadyIR,
    bindings: Bindings,
    callAuth: CallAuth,
  ): Promise<ServiceError | null> {
    const name = fieldOf(bindings.file, 'name');

    for (let attempt = 1; ; attempt++) {
      const checked = await this.sent(ready, bindings, callAuth).then(
        (sent) => (sent.result.ok ? null : serviceErrorOf(sent.result)),
        (error: unknown): ServiceError => ({
          status: 0,
          output: reasonOf(error),
        }),
      );

      if (!checked) {
        return null;
      }

      const failure = readinessFailureAfter(
        checked.status,
        attempt,
        ready.attempts,
      );

      if (failure === 'refused') {
        return {
          status: checked.status,
          output: `the check of the file ${String(name)} was refused: ${checked.output}`,
        };
      }

      if (failure === 'not-ready') {
        return {
          status: checked.status,
          output: `the file ${String(name)} was not ready after ${ready.attempts} attempts: ${checked.output}`,
        };
      }

      await this.sleep(READY_EVERY_MS);
    }
  }

  async tool(
    definitions: readonly DefinedIntegration[],
    named: ToolName,
    task: TaskView,
  ): Promise<ResolvedTool | null> {
    return this.resolved(definitions, named, {
      teamId: task.teamId,
      given: {
        task: taskBinding(task),
      } satisfies Readonly<Record<Exclude<ToolVariable, 'inputs'>, unknown>>,
    });
  }

  async toolWithoutTask(
    definitions: readonly DefinedIntegration[],
    named: ToolName,
    teamId: TeamId,
  ): Promise<ResolvedTool | null> {
    return this.resolved(definitions, named, {
      teamId,
      given: {
        task: NO_TASK,
      } satisfies Readonly<Record<Exclude<ToolVariable, 'inputs'>, unknown>>,
    });
  }

  async lookupTool(
    definitions: readonly DefinedIntegration[],
    named: ToolName,
    teamId: TeamId,
  ): Promise<ResolvedTool | null> {
    return this.resolved(definitions, named, {
      teamId,
      given: {} satisfies Readonly<
        Record<Exclude<LookupVariable, 'inputs'>, unknown>
      >,
    });
  }

  private async resolved(
    definitions: readonly DefinedIntegration[],
    named: ToolName,
    caller: ToolCaller,
  ): Promise<ResolvedTool | null> {
    const tool = named.value;
    const provided = await this.reader.providedTool(definitions, tool);

    if (!provided) {
      return null;
    }

    const resolved = !provided.tool.backing.spec
      ? this.written(provided, tool, caller)
      : provided.operation?.call.kind === 'mcp'
        ? this.served(provided, tool, caller)
        : this.generated(provided, tool);

    if (!resolved) {
      return null;
    }

    const { call, ...described } = resolved;

    return {
      ...described,
      attempt: (inputs, callAuth, withinMs) =>
        attempted(() => call(inputs, callAuth), withinMs),
    };
  }

  private written(
    { readable, tool: provided }: FoundTool,
    tool: string,
    caller: ToolCaller,
  ): CallableTool | null {
    const compiled = readable.tools.get(provided.name);
    const action = nonEmpty(provided.backing.action)
      ? readable.actions.get(provided.backing.action)
      : undefined;

    if (!compiled || !action) {
      return null;
    }

    const bound = { ...new EvaluationBudget().asVariable, ...caller.given };

    return {
      integration: readable.integration,
      provided,
      injectedSecrets:
        action.auth?.kind === 'secrets' ? action.auth.secrets : [],
      declared: DeclaredToolMapper.of(provided, readable.integration.name),
      defaultFor: (input) => {
        const written = compiled.inputs.find(
          (each) => each.name === input,
        )?.default;
        return written ? textOf(written, bound) : undefined;
      },
      tokenGoesTo: action.tokenGoesTo,
      effectKey: (inputs) =>
        compiled.idempotency
          ? textUnlessStopped(compiled.idempotency, { ...bound, inputs })
          : null,
      call: async (inputs, callAuth) => {
        const { result, bindings } = await this.sent(
          action,
          { ...bound, inputs },
          callAuth,
        );

        const answered = {
          ...bindings,
          response: result.response,
          status: result.status,
          capture: result.capture,
        };

        if (result.undecided !== undefined) {
          return {
            output: `The call was made. ${result.undecided}. Look whether it took effect before you make it again.`,
            usage: action.usage ? meteredFrom(action.usage, answered) : null,
          };
        }

        if (!result.ok) {
          const failure = upstreamErrorUsing(
            tool,
            result.status,
            result.response,
          );

          throw action.usage
            ? new MeteredCallFailure(
                failure,
                meteredFrom(action.usage, answered),
              )
            : failure;
        }

        const { against, budget } = EvaluationBudget.apart(answered);
        const output = compiled.output
          ? value(compiled.output, against)
          : result.capture;
        const unread = firstOf(budget.unanswered)?.reason ?? result.unread;

        return {
          output: plainJson(nonEmpty(unread) ? unreadAnswer(unread) : output),
          usage: action.usage ? meteredFrom(action.usage, answered) : null,
        };
      },
    };
  }

  private generated(
    { readable, tool: provided, operation }: FoundTool,
    tool: string,
  ): CallableTool | null {
    const auth = readable.apiSpec?.auth ?? null;

    if (!operation) {
      return null;
    }

    const server = calledServerOf(operation.call);
    // A tool that was kept from before the API moved still has the old server in it.
    const movedTo =
      server === null
        ? null
        : (readable.apiSpec?.spec.addressInsteadOf(server) ?? null);

    return {
      integration: readable.integration,
      provided,
      injectedSecrets: auth?.kind === 'secrets' ? auth.secrets : [],
      declared: DeclaredToolMapper.of(provided, readable.integration.name),
      defaultFor: () => undefined,
      tokenGoesTo: auth?.kind === 'oauth2' ? (movedTo ?? server) : null,
      effectKey: () => null,
      call: (inputs, callAuth) =>
        this.onBehalfOf(callAuth, async () => {
          if (movedTo !== null) {
            throw new TokenHostNotAgreedError(
              readable.integration.name,
              new URL(movedTo).host,
              false,
            );
          }

          const request = operationRequest(operation, inputs);
          const connection = callAuth.connection;
          const answering = (token: ConnectionToken | null) =>
            this.outbound.answer(request, auth, token, callAuth.credentials);
          const first = await answering(connection?.token ?? null);
          const refreshed =
            first.status === UNAUTHORIZED &&
            auth?.kind === 'oauth2' &&
            connection
              ? await connection.unauthorized(connection.token)
              : null;
          const answered = refreshed ? await answering(refreshed) : first;

          if (!answered.ok) {
            throw upstreamErrorUsing(tool, answered.status, answered.response);
          }

          const call = operation.call;

          if (call.kind !== 'graphql') {
            return unmetered(plainJson(answered.response));
          }

          const errors = graphqlErrorsOf(answered.response);

          if (errors !== null) {
            throw upstreamErrorUsing(tool, answered.status, errors);
          }

          return unmetered(plainJson(dataOf(answered.response, call.field)));
        }),
    };
  }

  private served(
    { readable, tool: provided, operation }: FoundTool,
    tool: string,
    caller: ToolCaller,
  ): CallableTool | null {
    const apiSpec = readable.apiSpec;
    const call = operation?.call;

    const server = apiSpec?.spec.url;

    if (apiSpec === null || !nonEmpty(server) || call?.kind !== 'mcp') {
      return null;
    }

    const auth = apiSpec.auth;
    const secrets = auth?.kind === 'secrets' ? auth.secrets : [];

    return {
      integration: readable.integration,
      provided,
      injectedSecrets: secrets,
      declared: DeclaredToolMapper.of(provided, readable.integration.name),
      defaultFor: () => undefined,
      tokenGoesTo: auth?.kind === 'oauth2' ? server : null,
      effectKey: () => null,
      call: (inputs, callAuth) =>
        this.onBehalfOf(callAuth, async () => {
          const connection =
            auth?.kind === 'oauth2' ? callAuth.connection : null;
          const calling = (token: ConnectionToken | null) =>
            this.sessions.call(
              [
                caller.teamId.value,
                readable.integration.key.value,
                auth?.kind ?? 'none',
                connection?.owner.key ?? 'team',
                versionOf(token?.access ?? null),
              ].join(':'),
              server,
              call.tool,
              inputs,
              {
                connection: token,
                secrets,
                credentials: callAuth.credentials,
              },
            );

          try {
            return unmetered(
              mcpOutput(await refreshingOnce(calling, connection), tool),
            );
          } catch (error) {
            throw failedUsing(tool, server, error);
          }
        }),
    };
  }

  async refresh(
    definitions: readonly DefinedIntegration[],
    owner: { readonly teamId: TeamId; readonly workspaceId: WorkspaceId },
    integration: IntegrationKey,
    refreshToken: RefreshToken,
    madeThrough: (client: OAuth2ClientId) => boolean,
    agreed: TokenDestinations,
  ): Promise<RefreshResult> {
    return this.scope.within(owner.workspaceId, () =>
      this.refreshInScope(
        definitions,
        owner.teamId,
        integration,
        refreshToken,
        madeThrough,
        agreed,
      ),
    );
  }

  private async refreshInScope(
    definitions: readonly DefinedIntegration[],
    teamId: TeamId,
    integration: IntegrationKey,
    refreshToken: RefreshToken,
    madeThrough: (client: OAuth2ClientId) => boolean,
    agreed: TokenDestinations,
  ): Promise<RefreshResult> {
    const written = this.find(definitions, integration)?.connection?.oauth2;
    const oauth2 = written
      ? await this.discovery.endpoints(written).catch((error: unknown) => {
          if (error instanceof EgressBlockedError) {
            return null;
          }

          throw error;
        })
      : null;

    if (!written || !oauth2) {
      return { kind: 'not-refreshable' };
    }

    const kept =
      written.discoverAt === null
        ? null
        : agreed.agreedInsteadOf(oauth2.token, written.discoverAt);

    if (kept !== null) {
      return this.refreshWhereAgreed(
        teamId,
        integration,
        { ...oauth2, token: kept },
        refreshToken,
        madeThrough,
      );
    }

    const client = await this.clients
      .existingFor(teamId, integration, {
        own: ownClientOf(oauth2),
        server: authorizationServerOf(oauth2),
      })
      .catch((error: unknown) => {
        if (error instanceof OAuth2ClientSecretRefusedError) {
          return null;
        }

        throw error;
      });

    if (!client) {
      return { kind: 'not-refreshable' };
    }

    if (!madeThrough(OAuth2ClientId.of(client.id))) {
      return { kind: 'other-client' };
    }

    if (!agreed.allowRefreshAt(oauth2.token, written.discoverAt)) {
      return { kind: 'other-token-url' };
    }

    const tokens = await this.exchange.refresh(
      oauth2,
      client,
      refreshToken.value,
    );

    return tokens
      ? { kind: 'refreshed', tokens, tokenUrl: oauth2.token }
      : { kind: 'failed' };
  }

  // Nothing goes to the address that the server names now, as nobody agreed to it.
  private async refreshWhereAgreed(
    teamId: TeamId,
    integration: IntegrationKey,
    oauth2: OAuth2Endpoints,
    refreshToken: RefreshToken,
    madeThrough: (client: OAuth2ClientId) => boolean,
  ): Promise<RefreshResult> {
    const client = await this.clients.existingAt(
      teamId,
      integration,
      oauth2.token,
    );
    const tokens =
      client && madeThrough(OAuth2ClientId.of(client.id))
        ? await this.exchange.refresh(oauth2, client, refreshToken.value)
        : null;

    return tokens
      ? { kind: 'refreshed', tokens, tokenUrl: oauth2.token }
      : { kind: 'moved-token-url' };
  }

  private sent(
    request: RequestIR,
    bindings: Bindings,
    callAuth: CallAuth,
  ): Promise<Sent> {
    const network = request.fromNetwork;

    if (network) {
      return this.sentFromNetwork(request, network, bindings, callAuth);
    }

    return this.onBehalfOf(callAuth, () =>
      this.sentInScope(request, bindings, callAuth),
    );
  }

  private async sentFromNetwork(
    request: RequestIR,
    network: NonNullable<RequestIR['fromNetwork']>,
    bindings: Bindings,
    callAuth: CallAuth,
  ): Promise<Sent> {
    const workspace = await this.limited(callAuth);

    return {
      result: await this.network.run(
        request,
        bindings,
        callAuth.credentials,
        workspace.value,
        network,
      ),
      bindings,
    };
  }

  private async sentInScope(
    request: RequestIR,
    bindings: Bindings,
    callAuth: CallAuth,
    file?: SentFile,
  ): Promise<Sent> {
    const call = (token: ConnectionToken | null) =>
      file
        ? this.outbound.upload(
            request,
            bindings,
            callAuth.credentials,
            file,
            token,
          )
        : this.outbound.run(request, bindings, callAuth.credentials, token);
    const connection = callAuth.connection;
    const result = await call(connection?.token ?? null);

    if (
      result.status !== UNAUTHORIZED ||
      request.auth?.kind !== 'oauth2' ||
      !connection
    ) {
      return { result, bindings };
    }

    const refreshed = await connection.unauthorized(connection.token);

    return { result: refreshed ? await call(refreshed) : result, bindings };
  }

  private async onBehalfOf<T>(
    callAuth: CallAuth,
    work: () => Promise<T>,
  ): Promise<T> {
    return this.scope.within(await this.limited(callAuth), work);
  }

  private async limited(callAuth: CallAuth): Promise<WorkspaceId> {
    const workspace = await callAuth.workspace();

    if (!(await this.limits.take(workspace.value))) {
      throw new OutboundLimitReachedError(this.limits.perSecond);
    }

    return workspace;
  }

  private readable(
    definitions: readonly DefinedIntegration[],
  ): readonly ReadableIntegration[] {
    const cached = this.#read.get(definitions);

    if (cached) {
      return cached;
    }

    const read = this.reader.readable(definitions).integrations;
    this.#read.set(definitions, read);

    return read;
  }

  private find(
    definitions: readonly DefinedIntegration[],
    integration: IntegrationKey,
  ): ReadableIntegration | undefined {
    return this.readable(definitions).find((each) =>
      each.integration.key.equals(integration),
    );
  }
}
