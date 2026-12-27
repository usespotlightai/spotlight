export const GITHUB_APP = Symbol('GITHUB_APP');

export interface GitHubAppPort {
  installUrl(): Promise<string | null>;

  // The name of the App in its address and in a mention. Null when GitHub does not say.
  slug(): Promise<string | null>;
}
