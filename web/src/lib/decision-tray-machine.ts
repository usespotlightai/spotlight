export type TrayChoice = {
  readonly known: ReadonlySet<string>;
  readonly at: string | null;
};

export type TrayChoiceEvent =
  | { readonly type: 'arrived'; readonly ids: readonly string[] }
  | { readonly type: 'shown'; readonly id: string };

export const NO_CHOICE: TrayChoice = { known: new Set(), at: null };

export const freshIn = (
  choice: TrayChoice,
  ids: readonly string[],
): string | null => ids.find((id) => !choice.known.has(id)) ?? null;

export const shownIn = (
  choice: TrayChoice,
  ids: readonly string[],
): string | null =>
  freshIn(choice, ids) ??
  ids.find((id) => id === choice.at) ??
  ids.at(0) ??
  null;

export const trayChoiceMachine = (
  choice: TrayChoice,
  event: TrayChoiceEvent,
): TrayChoice => {
  switch (event.type) {
    case 'arrived': {
      const fresh = freshIn(choice, event.ids);
      const arrived = new Set(event.ids);
      const left = [...choice.known].some((id) => !arrived.has(id));

      if (fresh === null && !left) {
        return choice;
      }

      return { known: arrived, at: fresh ?? choice.at };
    }
    case 'shown':
      return event.id === choice.at ? choice : { ...choice, at: event.id };
  }
};
