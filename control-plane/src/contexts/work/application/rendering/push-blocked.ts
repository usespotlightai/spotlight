export const PushBlocked = {
  byHook(reason: string): string {
    return [
      'A hook blocked this push. Nothing was pushed, and the pull request is unchanged.',
      reason.trim(),
    ]
      .filter(Boolean)
      .join(' ');
  },

  byOpening:
    'Nothing was pushed. The pull request is being opened. Push again in a minute.',
};
