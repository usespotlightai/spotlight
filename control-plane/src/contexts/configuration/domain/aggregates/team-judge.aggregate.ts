import { TeamJudgeCreated } from '@configuration/domain/events/team-judge-created.event';
import { TeamJudgeDeleted } from '@configuration/domain/events/team-judge-deleted.event';
import { TeamJudgeUpdated } from '@configuration/domain/events/team-judge-updated.event';
import {
  InvalidTeamJudgeError,
  type TeamJudgeField,
} from '@configuration/domain/exceptions/invalid-team-judge.error';
import { TeamJudgeVersionConflictError } from '@configuration/domain/exceptions/team-judge-version-conflict.error';
import type { JudgeHarnessCheck } from '@configuration/domain/services/judge-harness-check';
import type { JudgeChoice } from '@configuration/domain/value-objects/judge-choice.vo';
import type { TeamJudgeId } from '@configuration/domain/value-objects/team-judge-id.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import type { ProfileKey } from '@shared-kernel/domain/value-objects/profile-key.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

interface Props {
  readonly id: TeamJudgeId;
  readonly teamId: TeamId;
  readonly choice: JudgeChoice;
  readonly version: number;
}

interface State extends Props {
  readonly deleted: boolean;
}

/** A harness profile of the team, as the judge would take it: its key, and the variables it puts in the sandbox. */
export interface JudgeProfileOption {
  readonly key: ProfileKey;
  readonly sandboxVariables: readonly string[];
  readonly native: Readonly<Record<string, unknown>>;
}

/** What the team's judge may run on: a profile of the team, on a harness, model and effort a runner can start. */
export interface JudgeSetting {
  readonly choice: JudgeChoice;
  readonly profiles: readonly JudgeProfileOption[];
  readonly harnesses: JudgeHarnessCheck;
}

/** Why the judge cannot judge, or null when it can. */
export interface JudgeProblem {
  readonly field: TeamJudgeField;
  readonly reason: string;
}

// Names a harness resolves to whichever model is newest, so readings judged under one name would drift between models.
const MODEL_ALIASES = new Set([
  'default',
  'best',
  'latest',
  'opus',
  'opusplan',
  'sonnet',
  'haiku',
]);

const isAlias = (model: string): boolean => {
  const name = model.toLowerCase().replace(/\[[^\]]*\]$/, '');

  return MODEL_ALIASES.has(name) || name.endsWith('-latest');
};

const problemOf = ({
  choice,
  profiles,
  harnesses,
}: JudgeSetting): JudgeProblem | null => {
  const profile = profiles.find((each) => each.key.equals(choice.profile));

  if (!profile) {
    return {
      field: 'profile',
      reason: `Harness profile ${choice.profile.value} not found on this team.`,
    };
  }

  // A judge gets no sandbox env, so a sign-in the profile passes only that way would leave the judge unable to run.
  const keys = harnesses.keysOf(choice.harness.value);
  const signIn = profile.sandboxVariables.find((each) => keys.includes(each));

  if (signIn !== undefined) {
    return {
      field: 'profile',
      reason: `Judges can’t use sandbox environment variables. Save ${signIn} as a workspace secret with the same name.`,
    };
  }
  // A judge reads untrusted run output, so it starts nothing beside its model.
  const tools = harnesses.toolsIn(choice.harness.value, profile.native);

  if (tools.length > 0) {
    return {
      field: 'profile',
      reason: `Judges can’t use tools. Remove ${tools.join(', ')} from the profile’s native settings for ${choice.harness.value}.`,
    };
  }
  if (isAlias(choice.model.value)) {
    return {
      field: 'model',
      reason: `Use a model ID such as claude-opus-5-5 instead of the alias ${choice.model.value}.`,
    };
  }

  return harnesses.problemOf(choice);
};

const rejectUnusable = (setting: JudgeSetting): void => {
  const problem = problemOf(setting);

  if (problem) {
    throw new InvalidTeamJudgeError(problem.field, problem.reason);
  }
};

/** The one judge of a team's replays: every judging session for the team runs on it, whatever the judged run ran on. */
export class TeamJudge extends EventRecorder {
  private constructor(private readonly state: State) {
    super();
  }

  static set(
    input: JudgeSetting & { id: TeamJudgeId; teamId: TeamId; by: ChangeActor },
  ): TeamJudge {
    rejectUnusable(input);

    const created = new TeamJudge({
      id: input.id,
      teamId: input.teamId,
      choice: input.choice,
      version: 0,
      deleted: false,
    });

    created.record(
      new TeamJudgeCreated(
        created.id,
        created.teamId,
        ConfigurationChange.created(created.whatChanged, input.by),
      ),
    );

    return created;
  }

  static rehydrate(input: Props): TeamJudge {
    if (input.version < 1) {
      throw new InconsistentStateError(
        'team judge',
        'was stored without a version',
      );
    }

    return new TeamJudge({ ...input, deleted: false });
  }

  assertVersion(version: number): void {
    if (version !== this.version) {
      throw new TeamJudgeVersionConflictError();
    }
  }

  update(setting: JudgeSetting, by: ChangeActor): TeamJudge {
    this.guardLive();
    rejectUnusable(setting);

    if (setting.choice.equals(this.choice)) {
      return this;
    }

    const updated = this.with({ choice: setting.choice });

    updated.record(
      new TeamJudgeUpdated(
        this.id,
        this.teamId,
        ConfigurationChange.updated(this.whatChanged, by),
      ),
    );

    return updated;
  }

  delete(by: ChangeActor): TeamJudge {
    this.guardLive();

    const deleted = this.with({ deleted: true });

    deleted.record(
      new TeamJudgeDeleted(
        this.id,
        this.teamId,
        ConfigurationChange.deleted(this.whatChanged, by),
      ),
    );

    return deleted;
  }

  /** Why the judge cannot judge with the team's profiles and runners as they are now, or null when it can. */
  problemWith(
    profiles: readonly JudgeProfileOption[],
    harnesses: JudgeHarnessCheck,
  ): JudgeProblem | null {
    return problemOf({ choice: this.choice, profiles, harnesses });
  }

  /** Whether the judge runs with this harness profile. */
  runsWith(profile: ProfileKey): boolean {
    return this.choice.profile.equals(profile);
  }

  get id(): TeamJudgeId {
    return this.state.id;
  }

  get teamId(): TeamId {
    return this.state.teamId;
  }

  get choice(): JudgeChoice {
    return this.state.choice;
  }

  get version(): number {
    return this.state.version;
  }

  get isNew(): boolean {
    return this.state.version === 0;
  }

  get isDeleted(): boolean {
    return this.state.deleted;
  }

  private get whatChanged() {
    return {
      resource: 'team-judge' as const,
      id: this.id.value,
      key: 'judge',
    };
  }

  private with(change: Partial<State>): TeamJudge {
    const next = new TeamJudge({ ...this.state, ...change });

    next.inheritEvents(this);

    return next;
  }

  private guardLive(): void {
    if (this.isDeleted) {
      throw new InconsistentStateError(
        'team judge',
        'was changed after it was deleted',
      );
    }
  }
}
