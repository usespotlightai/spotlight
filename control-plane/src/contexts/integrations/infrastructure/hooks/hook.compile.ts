import {
  HOOKS,
  hookAt,
} from '@integrations/application/rendering/hook-problems';
import { InvalidHookError } from '@integrations/domain/exceptions/invalid-hook.error';
import { readsChangedPaths } from '@integrations/domain/services/changed-path-reads';
import { readsASecret } from '@integrations/domain/services/secret-reads';
import { DefinitionDocument } from '@integrations/domain/value-objects/definition-document.vo';
import {
  HookEvent,
  type HookEventName,
} from '@integrations/domain/value-objects/hook-event.vo';
import { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import { HookMatch } from '@integrations/domain/value-objects/hook-match.vo';
import { HookStepName } from '@integrations/domain/value-objects/hook-step-name.vo';
import {
  Hook,
  type HookSigning,
  type HookStep,
} from '@integrations/domain/value-objects/hook.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import {
  firingScope,
  steppingScope,
} from '@integrations/infrastructure/hooks/hook-scopes';
import {
  type HookFile,
  type HookStepFile,
  hookSchema,
} from '@integrations/infrastructure/hooks/hook.schema';
import {
  isExpression,
  written,
} from '@integrations/infrastructure/integrations/integration.schema';
import {
  piecesIn,
  type Structured,
  type Templated,
} from '@integrations/infrastructure/integrations/templating';
import type {
  ConditionParts,
  Expression,
  ExpressionEnginePort,
  ExpressionSpan,
} from '@platform/expressions/expression-engine.port';
import { ExpressionError } from '@platform/expressions/expression.errors';
import type { Scope } from '@platform/expressions/scope';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';

export type Returns = 'bool' | null;

interface HookPlace {
  readonly scope: Scope;
  readonly returns: Returns;
}

interface HookExpressionError {
  readonly message: string;
  readonly span: ExpressionSpan | null;
  readonly suggestion: string | null;
}

export interface HookCheckResult {
  readonly type: string | null;
  readonly errors: readonly HookExpressionError[];
}

export type HookStepIR =
  | {
      readonly name: string;
      readonly kind: 'call';
      readonly tool: string;
      readonly with: Structured;
    }
  | {
      readonly name: string;
      readonly kind: 'request';
      readonly url: Templated;
      readonly headers: readonly {
        readonly name: string;
        readonly value: Templated;
      }[];
      readonly body: Structured | null;
      readonly fromNetwork: boolean;
      readonly placement: RunnerPlacement;
    };

type HookSigningIR =
  | { readonly kind: 'hmac' }
  | { readonly kind: 'oidc'; readonly audience: string };

export interface HookIR {
  readonly hook: Hook;
  readonly on: HookEventName;
  readonly when: Expression | null;
  // Of a condition that reads the changed paths.
  readonly whenParts: ConditionParts | null;
  readonly vars: Readonly<Record<string, string>>;
  readonly steps: readonly HookStepIR[];
  readonly brief: Templated | null;
  readonly signing: HookSigningIR | null;
}

export type CompiledHook =
  | {
      readonly ok: true;
      readonly ir: HookIR;
      readonly document: DefinitionDocument;
      readonly places: ReadonlyMap<string, HookPlace>;
    }
  | {
      readonly ok: false;
      readonly problems: readonly ConfigurationProblem[];
    };

const addressOf = (raw: unknown): string => {
  const key =
    typeof raw === 'object' && raw !== null && 'key' in raw
      ? raw.key
      : undefined;

  return typeof key === 'string' && key.trim() !== ''
    ? hookAt(key.trim())
    : HOOKS;
};

const staticUrl = (raw: string): URL | null => {
  if (raw.includes('${{')) {
    return null;
  }

  try {
    return new URL(raw);
  } catch {
    return null;
  }
};

const wrote = (raw: unknown, field: string): boolean =>
  typeof raw === 'object' && raw !== null && field in raw;

const documented = (file: HookFile, raw: unknown): DefinitionDocument => {
  const { failure, timeoutSeconds, ...rest } = file;

  return DefinitionDocument.of({
    ...rest,
    ...(wrote(raw, 'failure') ? { failure } : {}),
    ...(wrote(raw, 'timeoutSeconds') ? { timeoutSeconds } : {}),
    signing:
      file.signing && 'secretVersion' in file.signing
        ? { secretVersion: file.signing.secretVersion }
        : file.signing,
  });
};

const signingOf = (file: HookFile): HookSigningIR | null => {
  if (!file.signing) {
    return null;
  }

  return 'oidc' in file.signing
    ? { kind: 'oidc', audience: file.signing.oidc.audience }
    : { kind: 'hmac' };
};

class HookReading {
  readonly problems: ConfigurationProblem[] = [];
  readonly places = new Map<string, HookPlace>();

  constructor(
    private readonly expressions: ExpressionEnginePort,
    private readonly path: string,
  ) {}

  expression(
    raw: string,
    at: FieldPath,
    scope: Scope,
    returns: Returns,
  ): Expression | null {
    if (readsASecret(raw)) {
      this.problem(
        at,
        'reads a secret’s value. No hook may read a secret. A hook signs its requests with its own secret',
      );

      return null;
    }

    const source = isExpression(raw) ? written(raw) : raw;
    const result = checkedAgainst(this.expressions, source, scope, returns);

    this.places.set(at.rendered, { scope, returns });

    for (const error of result.errors) {
      this.problem(at, error.message);
    }

    if (result.errors.length > 0) {
      return null;
    }

    try {
      return this.expressions.compile(source, { location: at.rendered });
    } catch (error) {
      this.problem(
        at,
        error instanceof ExpressionError ? error.message : String(error),
      );

      return null;
    }
  }

  templated(raw: string, at: FieldPath, scope: Scope): Templated {
    if (isExpression(raw)) {
      const whole = this.expression(raw, at, scope, null);

      return { parts: whole ? [whole] : [] };
    }

    const parts: (string | Expression)[] = [];
    let from = 0;

    for (const found of piecesIn(raw)) {
      const start = found.at;

      if (start > from) {
        parts.push(raw.slice(from, start));
      }

      const piece = this.expression(found.written, at, scope, null);
      if (piece) {
        parts.push(piece);
      }

      from = start + found.written.length;
    }

    if (from < raw.length || parts.length === 0) {
      parts.push(raw.slice(from));
    }

    return { parts };
  }

  structured(raw: unknown, at: FieldPath, scope: Scope): Structured {
    if (typeof raw === 'string') {
      return { kind: 'templated', templated: this.templated(raw, at, scope) };
    }

    if (Array.isArray(raw)) {
      return {
        kind: 'list',
        items: raw.map((each, index) =>
          this.structured(each, at.to(index), scope),
        ),
      };
    }

    if (raw !== null && typeof raw === 'object') {
      return {
        kind: 'map',
        entries: Object.entries(raw).map(([key, each]) => ({
          key,
          value: this.structured(each, at.to(key), scope),
        })),
      };
    }

    return {
      kind: 'value',
      value: typeof raw === 'number' || typeof raw === 'boolean' ? raw : null,
    };
  }

  step(
    step: HookStepFile,
    index: number,
    on: HookEventName,
    earlier: readonly string[],
  ): HookStepIR {
    const at = FieldPath.of(['steps', index]);
    const scope = steppingScope(on, earlier);

    if (step.call !== undefined) {
      return {
        name: step.name,
        kind: 'call',
        tool: step.call,
        with: this.structured(step.with ?? {}, at.to('with'), scope),
      };
    }

    const request = step.request;

    if (request === undefined) {
      throw new InconsistentStateError(
        'hook step',
        `${step.name} neither calls a tool nor makes a request`,
      );
    }
    const place = at.to('request');

    return {
      name: step.name,
      kind: 'request',
      url: this.templated(request.url, place.to('url'), scope),
      headers: Object.entries(request.headers).map(([name, value]) => ({
        name: name.toLowerCase(),
        value: this.templated(value, place.to('headers', name), scope),
      })),
      body:
        request.body === undefined
          ? null
          : this.structured(request.body, place.to('body'), scope),
      fromNetwork: request.from === 'network',
      placement: RunnerPlacement.of(request.runners ?? []),
    };
  }

  problem(at: FieldPath, reason: string): void {
    this.problems.push(
      ConfigurationProblem.of({ path: this.path, at, reason }),
    );
  }
}

export const checkedAgainst = (
  expressions: ExpressionEnginePort,
  source: string,
  scope: Scope,
  returns: Returns,
): HookCheckResult => {
  const checked = expressions.check(source, scope);

  if (!checked.valid) {
    return {
      type: null,
      errors: [
        {
          message: checked.reason,
          span: checked.span,
          suggestion: checked.suggestion,
        },
      ],
    };
  }

  if (returns === 'bool' && checked.type !== 'bool' && checked.type !== 'dyn') {
    return {
      type: checked.type,
      errors: [
        {
          message: `must return a bool, not a ${checked.type}`,
          span: {
            start: source.length - source.trimStart().length,
            end: source.trimEnd().length,
          },
          suggestion: null,
        },
      ],
    };
  }

  return { type: checked.type, errors: [] };
};

const domainStep = (step: HookStepFile): HookStep =>
  step.call !== undefined
    ? {
        name: HookStepName.of(step.name),
        kind: 'call',
        tool: ToolName.of(step.call),
      }
    : {
        name: HookStepName.of(step.name),
        kind: 'request',
        url: staticUrl(step.request?.url ?? ''),
        headers: Object.keys(step.request?.headers ?? {}),
        fromNetwork: (step.request?.from ?? Hook.DEFAULTS.from) === 'network',
        placement: RunnerPlacement.of(step.request?.runners ?? []),
      };

const signingKind = (file: HookFile): HookSigning | null =>
  signingOf(file)?.kind ?? null;

export const compileHook = (
  raw: unknown,
  expressions: ExpressionEnginePort,
): CompiledHook => {
  const path = addressOf(raw);
  const read = hookSchema.safeParse(raw);

  if (!read.success) {
    return {
      ok: false,
      problems: read.error.issues.map((issue) =>
        ConfigurationProblem.of({
          path,
          at: FieldPath.of(issue.path),
          reason: issue.message,
        }),
      ),
    };
  }

  const file = read.data;
  const on = file.on;
  const event = HookEvent.of(on);
  const reading = new HookReading(expressions, path);
  let hook: Hook | null = null;

  try {
    hook = Hook.of({
      key: HookKey.of(file.key),
      event,
      match: HookMatch.written(
        {
          tools: file.match.tools.map((tool) => ToolName.of(tool)),
          lines: file.match.lines,
          stations: file.match.stations,
          repositories: file.match.repositories,
          paths: file.match.paths,
        },
        event,
      ),
      when: file.when ?? null,
      steps: file.steps.map(domainStep),
      signing: signingKind(file),
      failure: file.failure,
      timeoutSeconds: file.timeoutSeconds,
      briefs: file.brief !== undefined,
    });
  } catch (error) {
    if (!(error instanceof InvalidHookError)) {
      throw error;
    }

    reading.problem(error.at, error.because);
  }

  const scope = firingScope(on);
  const when =
    file.when === undefined
      ? null
      : reading.expression(file.when, FieldPath.of(['when']), scope, 'bool');
  const steps = file.steps.map((step, index) =>
    reading.step(
      step,
      index,
      on,
      file.steps.slice(0, index).map((each) => each.name),
    ),
  );

  const brief =
    file.brief === undefined
      ? null
      : reading.templated(
          file.brief,
          FieldPath.of(['brief']),
          steppingScope(
            on,
            file.steps.map((step) => step.name),
          ),
        );

  if (!hook || reading.problems.length > 0) {
    return { ok: false, problems: reading.problems };
  }

  return {
    ok: true,
    ir: {
      hook,
      on,
      when,
      whenParts:
        when && readsChangedPaths(when.source)
          ? expressions.partsOf(when.source)
          : null,
      vars: file.vars,
      steps,
      brief,
      signing: signingOf(file),
    },
    document: documented(file, raw),
    places: reading.places,
  };
};

export interface WrittenHook extends Omit<
  HookFile,
  'failure' | 'timeoutSeconds'
> {
  readonly failure: HookFile['failure'] | null;
  readonly timeoutSeconds: number | null;
}

export const writtenHookOf = (raw: unknown): WrittenHook | null => {
  const read = hookSchema.safeParse(raw);

  if (!read.success) {
    return null;
  }

  return {
    ...read.data,
    failure: wrote(raw, 'failure') ? read.data.failure : null,
    timeoutSeconds: wrote(raw, 'timeoutSeconds')
      ? read.data.timeoutSeconds
      : null,
  };
};

export const secretIn = (
  raw: unknown,
): { readonly secret: string | null; readonly version: number } | null => {
  const read = hookSchema.safeParse(raw);

  if (
    !read.success ||
    !read.data.signing ||
    !('secretVersion' in read.data.signing)
  ) {
    return null;
  }

  return {
    secret: read.data.signing.secret ?? null,
    version: read.data.signing.secretVersion,
  };
};
