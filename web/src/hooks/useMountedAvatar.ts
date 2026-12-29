import { prefersReducedMotion } from 'open-bot-avatar/dom';
import { type RefObject, useEffect, useRef } from 'react';

import {
  type AgentLook,
  type AgentMood,
  EYE_COLOR,
  GREETING_STATE,
  MOOD_STATES,
  NOD_SECONDS,
  NOD_STATE,
  SHAPE_DEFINITIONS,
  SMALL_MOOD_STATES,
} from '@/lib/agent-avatar';
import { type MountedAvatar, mountAvatar } from '@/lib/mount-avatar';
import { busy } from '@/lib/team-agent';

type MountedAvatarOptions = AgentLook & {
  readonly mood: AgentMood;
  readonly still: boolean;
  readonly small: boolean;
  readonly greeting: boolean;
  readonly attentive: boolean;
};

export function useMountedAvatar<T extends HTMLElement>({
  shape,
  color,
  mood,
  still,
  small,
  greeting,
  attentive,
}: MountedAvatarOptions): RefObject<T | null> {
  const host = useRef<T>(null);
  const avatar = useRef<MountedAvatar>(null);
  const lastMood = useRef(mood);

  // Updates the mounted avatar, so one mood eases into the next. An agent that
  // gets work nods first.
  useEffect(() => {
    if (!host.current) {
      return;
    }

    const moods = small ? SMALL_MOOD_STATES : MOOD_STATES;
    const options = {
      definition: SHAPE_DEFINITIONS[shape],
      color,
      eyeColor: EYE_COLOR,
      state: greeting ? GREETING_STATE : moods[mood],
      still,
      // A paused agent sleeps: it does not look, but a click still moves it.
      follows: attentive && !still && mood !== 'asleep',
      pokeable: attentive && !still,
    };

    const getsWork = !busy(lastMood.current) && busy(mood);
    lastMood.current = mood;

    if (!avatar.current) {
      avatar.current = mountAvatar(host.current, options);
      return;
    }

    if (!getsWork || greeting || still || prefersReducedMotion()) {
      avatar.current.update(options);
      return;
    }

    avatar.current.update({ ...options, state: NOD_STATE, follows: false });
    const nodded = window.setTimeout(
      () => avatar.current?.update(options),
      NOD_SECONDS * 1000,
    );

    return () => window.clearTimeout(nodded);
  }, [shape, color, mood, still, small, greeting, attentive]);

  useEffect(
    () => () => {
      avatar.current?.destroy();
      avatar.current = null;
    },
    [],
  );

  return host;
}
