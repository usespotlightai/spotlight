// Greedy, as a password that nobody escaped can hold an @ itself.
const USER_INFO = /\/\/[^\s/?#]*@/g;

// Anything shorter would take words out of an answer that have nothing to do with it.
const SHORTEST = 8;

// Far more than anybody needs, and little enough for each header, log and page that shows one.
export const MOST_ADDRESS_CHARACTERS = 8_192;

/** Takes the user and the password out of an address, however it is written, and out of each address inside it. */
export const addressWithoutPassword = (address: string): string => {
  if (!URL.canParse(address)) {
    return withoutPasswords(address);
  }

  const url = new URL(address);

  if (url.username === '' && url.password === '') {
    return withoutPasswords(address);
  }

  url.username = '';
  url.password = '';

  return withoutPasswords(url.href);
};

/** Takes the user and the password out of each address in free text, where nobody can tell where an address with spaces ends. */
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

/** What nobody else may read of an address with a password: the whole of it, as an error may name it, and the password as it is written, as it is read, and as the request carries it. */
export const passwordsIn = (address: string): readonly string[] => {
  if (!URL.canParse(address)) {
    return [];
  }

  const { username, password, href } = new URL(address);

  if (username === '' && password === '') {
    return [];
  }

  // A token can stand in the place of the user.
  const secret = password === '' ? username : password;

  return [
    address,
    href,
    secret,
    decoded(secret),
    base64Of(`${decoded(username)}:${decoded(password)}`),
  ].filter((each) => each.length >= SHORTEST);
};
