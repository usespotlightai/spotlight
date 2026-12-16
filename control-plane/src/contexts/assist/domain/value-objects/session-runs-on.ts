import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';

/** A harness profile as a session runs with it, as the context that orders the session read it. */
interface SessionProfile {
  readonly key: string;
  readonly rules: readonly {
    readonly decision: 'allow' | 'ask' | 'deny';
    readonly kind: 'read' | 'edit' | 'execute';
    readonly pattern: string | null;
  }[];
  readonly mcpServers: readonly {
    readonly name: string;
    readonly command: string;
    readonly args: readonly string[];
    readonly env: Readonly<Record<string, string>>;
  }[];
  readonly native: Readonly<Record<string, unknown>>;
  readonly secrets: readonly string[];
  readonly sandboxEnv: readonly {
    readonly variable: string;
    readonly secret: string;
  }[];
}

/**
 * The harness, harness profile, model and effort a session runs on in place of its base run's, so it does not depend
 * on what the run it is based on ran on.
 */
export interface SessionRunsOn {
  readonly harness: string;
  readonly profile: SessionProfile;
  readonly model: string;
  readonly effort: string;
}

/** Refuses what the session would run on when its profile names a secret by no secret name: such a profile cannot run. */
export const assertRunnable = (runsOn: SessionRunsOn): void => {
  for (const secret of [
    ...runsOn.profile.secrets,
    ...runsOn.profile.sandboxEnv.map((each) => each.secret),
  ]) {
    SecretName.of(secret);
  }
};
