import { storedJournals } from '@/lib/query-cache';

const isStorybooks = (key: string) => key.toLowerCase().includes('storybook');

const forget = (storage: Storage) => {
  for (const key of Object.keys(storage)) {
    if (!isStorybooks(key)) {
      storage.removeItem(key);
    }
  }
};

export const forgetBrowserState = async (): Promise<void> => {
  forget(localStorage);
  forget(sessionStorage);
  document.title = '';
  await storedJournals.forget();
};
