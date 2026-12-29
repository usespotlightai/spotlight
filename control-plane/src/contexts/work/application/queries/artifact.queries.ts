export type ArtifactsOf =
  | { readonly kind: 'agent'; readonly agentId: string }
  | { readonly kind: 'chat'; readonly chatId: string };

export class ListArtifactsQuery {
  constructor(
    readonly teamId: string,
    readonly viewerId: string,
    readonly of: ArtifactsOf,
  ) {}
}

export class ReadArtifactQuery {
  constructor(
    readonly teamId: string,
    readonly artifactId: string,
    readonly viewerId: string,
  ) {}
}

export class LinkArtifactContentQuery {
  constructor(
    readonly teamId: string,
    readonly artifactId: string,
    readonly version: number,
    readonly viewerId: string,
  ) {}
}

export class OpenArtifactContentQuery {
  constructor(readonly token: string) {}
}
