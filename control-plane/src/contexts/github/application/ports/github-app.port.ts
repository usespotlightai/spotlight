export const GITHUB_APP = Symbol('GITHUB_APP');

export interface GitHubAppPort {
  installUrl(): Promise<string | null>;

  // The name of the App in its address and in a mention. Null when GitHub says there is none. Throws while GitHub does not answer.
  slug(): Promise<string | null>;
}
