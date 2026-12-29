import { itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { InvalidVoiceError } from '@work/domain/exceptions/invalid-voice.error';
import { IntegrationName } from '@work/domain/value-objects/integration-name.vo';
import type { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';

export const VOICE_KINDS = ['station', 'person', 'world', 'agent'] as const;

export type VoiceKind = (typeof VOICE_KINDS)[number];

export class Voice {
  private constructor(
    readonly kind: VoiceKind,
    readonly author: UserId | null,
    readonly run: RunId | null,
    readonly coAuthors: readonly UserId[] = [],
    readonly source: IntegrationName | null = null,
    // A named agent that speaks from its own chat, not the run of a station.
    readonly agent: SpeakingAgent | null = null,
  ) {}

  static agent(agent: SpeakingAgent): Voice {
    return new Voice('agent', null, null, [], null, agent);
  }

  static station(run: RunId | null = null): Voice {
    return new Voice('station', null, run);
  }

  static person(author: UserId, coAuthors: readonly UserId[] = []): Voice {
    const others = coAuthors.filter(
      (each, at) =>
        !each.equals(author) &&
        coAuthors.findIndex((other) => other.equals(each)) === at,
    );

    return new Voice('person', author, null, others);
  }

  static world(
    author: UserId | null = null,
    source: IntegrationName | null = null,
  ): Voice {
    return new Voice('world', author, null, [], source);
  }

  static fromHappening(
    happening: Happening,
    author: UserId | null = null,
  ): Voice {
    return Voice.world(author, IntegrationName.ofHappening(happening));
  }

  static of(input: {
    kind: string;
    author?: string | null;
    coAuthors?: readonly string[];
    run?: string | null;
    source?: string | null;
    agent?: SpeakingAgent | null;
  }): Voice {
    const agent = input.agent ?? null;

    if ((input.kind === 'agent') !== (agent !== null)) {
      throw new InvalidVoiceError('names an agent only when an agent speaks');
    }

    if ((input.source ?? null) !== null && input.kind !== 'world') {
      throw new InvalidVoiceError(
        `with a source belongs to the world, not to ${input.kind}`,
      );
    }

    if (input.kind === 'person') {
      if (!nonEmpty(input.author)) {
        throw new InvalidVoiceError('of a person needs their name');
      }

      return Voice.person(
        UserId.of(input.author),
        (input.coAuthors ?? []).map(UserId.of),
      );
    }

    if ((input.coAuthors?.length ?? 0) > 0) {
      throw new InvalidVoiceError(
        `with co-authors belongs to a person, not to ${input.kind}`,
      );
    }

    if (input.kind === 'world') {
      if (nonEmpty(input.run)) {
        throw new InvalidVoiceError('of the world names no run');
      }

      return Voice.world(
        nonEmpty(input.author) ? UserId.of(input.author) : null,
        input.source === undefined || input.source === null
          ? null
          : IntegrationName.of(input.source),
      );
    }

    if (nonEmpty(input.author)) {
      throw new InvalidVoiceError(
        `with a name belongs to a person, not to ${input.kind}`,
      );
    }

    if (agent) {
      return Voice.agent(agent);
    }

    if (input.kind !== 'station') {
      throw new InvalidVoiceError(`must be one of ${VOICE_KINDS.join(', ')}`);
    }

    return Voice.station(nonEmpty(input.run) ? RunId.of(input.run) : null);
  }

  equals(other: Voice): boolean {
    return (
      this.kind === other.kind &&
      (this.source === null
        ? other.source === null
        : other.source !== null && this.source.equals(other.source)) &&
      (this.author === null
        ? other.author === null
        : other.author !== null && this.author.equals(other.author)) &&
      (this.run === null
        ? other.run === null
        : other.run !== null && this.run.equals(other.run)) &&
      (this.agent === null
        ? other.agent === null
        : other.agent !== null && this.agent.equals(other.agent)) &&
      this.coAuthors.length === other.coAuthors.length &&
      this.coAuthors.every((each, at) => {
        const theirs = itemAt(other.coAuthors, at);
        return theirs !== undefined && each.equals(theirs);
      })
    );
  }

  get isStation(): boolean {
    return this.kind === 'station';
  }

  get isPerson(): boolean {
    return this.kind === 'person';
  }

  get isAgent(): boolean {
    return this.kind === 'agent';
  }

  get isWorld(): boolean {
    return this.kind === 'world';
  }
}
