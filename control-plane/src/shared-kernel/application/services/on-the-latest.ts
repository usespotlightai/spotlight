const MAX_ATTEMPTS = 3;

/**
 * Decides on what is stored, and again on what is stored by then when another writer saved it in between, a few times at most.
 *
 * The decision reads what it changes itself, so that its rules hold for what is there now, and all it does belongs in one transaction, so that a try that came too late leaves nothing behind. Work outside that transaction, as asking another service, would be done once for each try.
 */
export const onTheLatest = async <T>(
  stale: (error: unknown) => boolean,
  decide: () => Promise<T>,
): Promise<T> => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await decide();
    } catch (error) {
      if (!stale(error) || attempt >= MAX_ATTEMPTS) {
        throw error;
      }
    }
  }
};
