// Greedy, as a password that nobody escaped can hold an @ itself.
const USER_INFO = /\/\/[^\s/?#]*@/g;

// Anything shorter would take words out of an answer that have nothing to do with it.
const SHORTEST = 8;

/** Takes the user and the password out of each address in a text. */
export const withoutPasswords = (text: string): string =>
  text.replace(USER_INFO, '//');

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

const base64Of = (text: string): string =>
  btoa(String.fromCharCode(...new TextEncoder().encode(text)));

/** What a service can send back of the password in an address: as it is written, as it is read, and as the request carries it. */
export const passwordsIn = (address: string): readonly string[] => {
  if (!URL.canParse(address)) {
    return [];
  }

  const { username, password } = new URL(address);

  if (username === '' && password === '') {
    return [];
  }

  // A token can stand in the place of the user.
  const secret = password === '' ? username : password;

  return [
    secret,
    decoded(secret),
    base64Of(`${decoded(username)}:${decoded(password)}`),
  ].filter((each) => each.length >= SHORTEST);
};
