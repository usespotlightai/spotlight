import { InvalidIntegrationPartError } from '@integrations/domain/exceptions/invalid-integration-part.error';
import type { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';

const API_SPEC_KINDS = ['openapi', 'graphql', 'mcp'] as const;

export type ApiSpecKind = (typeof API_SPEC_KINDS)[number];

const DEEPEST_SELECTION = 5;

const LABELS: Readonly<Record<ApiSpecKind, string>> = {
  openapi: 'OpenAPI spec',
  graphql: 'GraphQL schema',
  mcp: 'MCP server',
};

const isWebAddress = (raw: string): boolean => {
  try {
    const url = new URL(raw);

    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
};

const hostOf = (url: string): string => new URL(url).host;

export class ApiSpec {
  private constructor(
    readonly kind: ApiSpecKind,
    readonly url: string | null,
    readonly document: string | null,
    readonly baseUrl: string | null,
    readonly depth: number | null,
    readonly injectedSecrets: readonly SecretName[],
    readonly connected: boolean,
    readonly fingerprint: string,
  ) {}

  static of(input: {
    kind: ApiSpecKind;
    url?: string | null;
    document?: string | null;
    baseUrl?: string | null;
    depth?: number | null;
    injectedSecrets?: readonly SecretName[];
    connected?: boolean;
    fingerprint: string;
  }): ApiSpec {
    const invalid = (because: string) =>
      new InvalidIntegrationPartError(input.kind, because);
    const url = input.url ?? null;
    const document = input.document ?? null;
    const baseUrl = input.baseUrl ?? null;
    const depth = input.depth ?? null;

    if (url === null && document === null) {
      throw invalid('is read from a url, or written out as its document');
    }

    if (url !== null && !isWebAddress(url)) {
      throw invalid('is read from a web address, as in https://…');
    }

    if (document !== null && document.trim() === '') {
      throw invalid('has a document with nothing in it');
    }

    if (input.kind !== 'openapi' && url === null) {
      throw invalid('names no url to call');
    }

    if (input.kind === 'mcp' && document !== null) {
      throw invalid(
        'cannot be written out as a document. An MCP server lists its tools when requested',
      );
    }

    if (baseUrl !== null && !isWebAddress(baseUrl)) {
      throw invalid('calls a base URL that is not a web address');
    }

    if (
      depth !== null &&
      (!Number.isInteger(depth) || depth < 1 || depth > DEEPEST_SELECTION)
    ) {
      throw invalid(
        `selects fields 1 to ${DEEPEST_SELECTION} levels deep in what it answers`,
      );
    }

    if (input.fingerprint.trim() === '') {
      throw invalid('was compiled without a fingerprint');
    }

    return new ApiSpec(
      input.kind,
      url,
      document,
      baseUrl,
      depth,
      input.injectedSecrets ?? [],
      input.connected ?? false,
      input.fingerprint,
    );
  }

  get label(): string {
    return LABELS[this.kind];
  }

  get listsToolsOnRequest(): boolean {
    return this.kind === 'mcp';
  }

  // The address that its operations call now, where this server is one from before it moved. Only for calls with the token of a connection, as those go to one host.
  addressInsteadOf(server: string): string | null {
    const address = this.baseUrl ?? this.url;

    return this.connected &&
      address !== null &&
      hostOf(address) !== hostOf(server)
      ? address
      : null;
  }

  get readsUrl(): boolean {
    return this.document === null;
  }
}
