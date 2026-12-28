export const NETWORK_CALLS = Symbol('NETWORK_CALLS');

export interface NetworkRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
  readonly timeoutMs: number;
  readonly secrets: readonly string[];
  // The names of the headers whose values must not be stored where the service sends them back.
  readonly confidentialHeaders: readonly string[];
  // The labels of the pull pools and trusts whose hosts may send it. Empty: any host of the workspace.
  readonly runners: readonly string[];
}

export interface NetworkResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
  // It is as long as an answer can be here, so the service may have said more.
  readonly mayBeCut: boolean;
  readonly ms: number;
  readonly error: string | null;
}

export type NetworkCallState =
  | { readonly kind: 'waiting' }
  | { readonly kind: 'answered'; readonly response: NetworkResponse }
  | { readonly kind: 'expired'; readonly claimed: boolean };

export interface NetworkCallsPort {
  queue(
    workspaceId: string,
    request: NetworkRequest,
    expiresAt: Date,
  ): Promise<string>;

  stateOf(callId: string): Promise<NetworkCallState>;

  answered(callId: string, until: Date): Promise<NetworkCallState>;
}
