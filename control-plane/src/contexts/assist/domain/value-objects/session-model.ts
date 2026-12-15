// A model and effort a session runs on in place of its base run's; null leaves the harness to choose.
export interface SessionModel {
  readonly model: string | null;
  readonly effort: string | null;
}
