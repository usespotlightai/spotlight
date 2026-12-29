export const ARTIFACT_LINKS = Symbol('ARTIFACT_LINKS');

export interface ArtifactLink {
  readonly artifactId: string;
  readonly version: number;
  readonly viewerId: string;
  readonly download: boolean;
}

// Addresses that open one version for one person for a short time. A browser frame sends no session, so the address says who opens it.
export interface ArtifactLinksPort {
  sign(link: ArtifactLink): { readonly url: string; readonly expiresAt: Date };

  // Null when Spotlight did not make the token, or when its time is over.
  open(token: string): ArtifactLink | null;
}
