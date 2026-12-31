// One after the other. What fails keeps none of the others from its turn, and is thrown at the end so that all of it is tried again.
export const eachOnItsOwn = async <T>(
  items: readonly T[],
  work: (item: T) => Promise<unknown>,
  failed: string,
): Promise<void> => {
  const errors: unknown[] = [];

  for (const item of items) {
    try {
      await work(item);
    } catch (error) {
      errors.push(error);
    }
  }

  if (errors.length > 0) {
    throw new AggregateError(errors, failed);
  }
};
