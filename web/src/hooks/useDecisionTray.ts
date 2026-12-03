import { useEffect, useReducer, useState } from 'react';

import { useStoredState } from '@/hooks/useStoredState';
import type { DecisionTray, DockedDecision } from '@/lib/decision-tray';
import {
  NO_CHOICE,
  shownIn,
  trayChoiceMachine,
} from '@/lib/decision-tray-machine';

export function useDecisionTray(
  conversation: string,
  decisions: readonly DockedDecision[],
): DecisionTray {
  const [choice, dispatch] = useReducer(trayChoiceMachine, NO_CHOICE);
  const [collapsed, storeCollapsed] = useStoredState(
    `spotlight.decision-tray-collapsed.${conversation}`,
    'false',
  );
  const open = collapsed !== 'true';
  const [cover, setCover] = useState(0);
  const ids = decisions.map((decision) => decision.id);

  useEffect(() => {
    dispatch({
      type: 'arrived',
      ids: decisions.map((decision) => decision.id),
    });
  }, [decisions]);

  const at = shownIn(choice, ids);
  const shown = decisions.find((decision) => decision.id === at) ?? null;
  const place = shown ? decisions.indexOf(shown) : -1;

  return {
    decisions,
    shown,
    open,
    cover,
    measure: setCover,
    show: (id) => {
      dispatch({ type: 'shown', id });
      storeCollapsed('false');
    },
    collapse: () => storeCollapsed('true'),
    step: (by) => {
      const next = decisions.at(place + by);

      if (next && place + by >= 0) {
        dispatch({ type: 'shown', id: next.id });
      }
    },
  };
}
