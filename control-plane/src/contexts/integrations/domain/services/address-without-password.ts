// Greedy, as a password that nobody escaped can hold an @ itself.
const USER_INFO = /\/\/[^\s/?#]*@/g;

/** Takes the user and the password out of each address in a text. */
export const withoutPasswords = (text: string): string =>
  text.replace(USER_INFO, '//');
