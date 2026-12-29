export const htmlElement = (node: Element | null | undefined): HTMLElement => {
  if (!(node instanceof HTMLElement)) {
    throw new Error('not an HTML element');
  }

  return node;
};
