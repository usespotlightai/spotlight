import { createContext, type ReactNode } from 'react';

export type DockedDecision = {
  readonly id: string;
  readonly kind: string;
  readonly label: string;
  // Whom it waits for, in words. Absent where that is always the person who reads it.
  readonly waitsFor?: string;
  readonly groupId: string;
  readonly group: string;
  readonly content: ReactNode;
};

export type DecisionTray = {
  readonly decisions: readonly DockedDecision[];
  readonly shown: DockedDecision | null;
  readonly open: boolean;
  readonly cover: number;
  readonly measure: (cover: number) => void;
  readonly show: (id: string) => void;
  readonly collapse: () => void;
  readonly step: (by: 1 | -1) => void;
};

export type Docked = {
  readonly controls: HTMLElement | null;
  readonly active: boolean;
};

export const DecisionTrayContext = createContext<DecisionTray | null>(null);

export const DockedContext = createContext<Docked | null>(null);

export const dockedIn = (
  tray: DecisionTray | null,
  id: string,
): DockedDecision | null =>
  tray?.decisions.find((decision) => decision.id === id) ?? null;

export const decisionGroups = (
  decisions: readonly DockedDecision[],
): readonly (readonly DockedDecision[])[] => {
  const groups = new Map<string, DockedDecision[]>();

  for (const decision of decisions) {
    groups.set(decision.groupId, [
      ...(groups.get(decision.groupId) ?? []),
      decision,
    ]);
  }

  return [...groups.values()];
};

export const pillLabel = (decisions: readonly DockedDecision[]): string =>
  decisions.length === 1 ? decisions[0].kind : decisions[0].group;
