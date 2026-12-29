import { useEffect, useState } from 'react';
import {
  NavigationType,
  useNavigationType,
  useSearchParams,
} from 'react-router';

import { useHeldChangeStack } from '@/hooks/api/useHeldChangeStack';
import { type ChangeStack, currentStacks, layerAt } from '@/lib/change-stack';
import { followedLayer } from '@/lib/followed-layer';
import { repositoryOf } from '@/lib/stack-repository';

interface Place {
  readonly asked: string | null;
  readonly stack: ChangeStack;
  readonly visit: number;
}

type StackSource = {
  readonly teamId?: string;
  /** Whether the stacks are from an earlier visit and the newest ones are on their way. */
  readonly catchingUp: boolean;
};

type StackInViewResult = {
  readonly current: readonly ChangeStack[];
  readonly stack: ChangeStack | null;
  /** The stack that took the place of the one on the page, which stays until the person asks for the newer one. */
  readonly newer: ChangeStack | null;
  readonly layerId: string | null;
  /** Changes when the person goes to another layer, and not when the layer they read moves within the stack. */
  readonly visit: number;
  readonly pick: (layerId: string) => void;
  readonly switchTo: (named: string) => void;
  readonly showNewer: () => void;
};

/** The stack the person reads, which stays until they ask for the newer one that took its place. */
const useReadStack = (
  newest: ChangeStack | null,
  { teamId, catchingUp }: StackSource,
) => {
  const [read, setRead] = useState<ChangeStack | null>(null);
  const replaced =
    read !== null &&
    newest !== null &&
    read.id !== newest.id &&
    read.repository === newest.repository;
  const held = useHeldChangeStack(teamId, replaced ? read : null);

  if (
    !replaced &&
    !catchingUp &&
    newest?.state === 'ready' &&
    newest !== read
  ) {
    setRead(newest);
  }

  return {
    stack: held ?? newest,
    newer: held && newest,
    showNewer: () => setRead(null),
  };
};

export function useStackInView(
  stacks: readonly ChangeStack[],
  source: StackSource,
): StackInViewResult {
  const [params, setParams] = useSearchParams();
  const following = useNavigationType() === NavigationType.Replace;
  const [place, setPlace] = useState<Place | null>(null);

  const current = currentStacks(stacks);
  const repository = params.get('repository');
  const newest =
    current.find((each) => repositoryOf(each) === repository) ??
    current.find((each) => each.repository === place?.stack.repository) ??
    current.at(0) ??
    null;

  const { stack, newer, showNewer } = useReadStack(newest, source);

  const asked = params.get('layer');
  const kept =
    place !== null &&
    stack !== null &&
    place.asked === asked &&
    place.stack.repository === stack.repository
      ? place
      : null;
  const layerId =
    kept && stack?.state === 'ready'
      ? followedLayer(kept.stack, asked, stack)
      : asked;

  if (kept === null && stack?.state === 'ready') {
    setPlace({
      asked,
      stack,
      visit: (place?.visit ?? 0) + (following ? 0 : 1),
    });
  }

  // The address names a layer by its position, so it follows the layer to its new one.
  useEffect(() => {
    if (layerId === asked) {
      return;
    }

    setParams(
      (now) => {
        const next = new URLSearchParams(now);

        if (layerId === null) {
          next.delete('layer');
        } else {
          next.set('layer', layerId);
        }

        return next;
      },
      { replace: true },
    );
  }, [layerId, asked, setParams]);

  const pick = (id: string) => {
    if (stack && layerAt(stack, layerId)?.layer.id === id) {
      return;
    }

    setParams((now) => {
      const next = new URLSearchParams(now);
      next.set('layer', id);
      return next;
    });
  };

  const switchTo = (named: string) =>
    setParams(new URLSearchParams({ repository: named }));

  return {
    current,
    stack,
    newer,
    layerId,
    visit: place?.visit ?? 0,
    pick,
    switchTo,
    showNewer,
  };
}
