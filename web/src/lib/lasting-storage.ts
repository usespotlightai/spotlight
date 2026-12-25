const ASKED_AT_KEY = 'spotlight:lasting-storage-asked-at';
const ASK_AGAIN_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

// Some browsers show a question to the person, so this asks once in a while and not at every start.
export const askForLastingStorage = async (
  now: () => number = Date.now,
): Promise<void> => {
  try {
    if (
      now() - Number(localStorage.getItem(ASKED_AT_KEY) ?? 0) <
        ASK_AGAIN_AFTER_MS ||
      (await navigator.storage.persisted())
    ) {
      return;
    }

    localStorage.setItem(ASKED_AT_KEY, String(now()));
    await navigator.storage.persist();
  } catch {
    return;
  }
};
