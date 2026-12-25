const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const COMMA = 0x2c;
const LIST = 0x5b;
const OBJECT = 0x7b;

/**
 * Whether a JSON text has more values than that, told from its bytes. Reading a value takes many times the memory of its
 * text, so this says no to a text before it is read. It counts what stands behind a comma, and lists and objects, so it
 * says yes only where reading would find more, though not always when it would.
 */
export const hasMoreValuesThan = (json: Uint8Array, most: number): boolean => {
  let within = false;
  let commas = 0;
  let opened = 0;

  for (let at = 0; at < json.length; at += 1) {
    const byte = json[at];

    if (within) {
      if (byte === BACKSLASH) {
        at += 1;
      } else if (byte === QUOTE) {
        within = false;
      }
    } else if (byte === QUOTE) {
      within = true;
    } else if (byte === COMMA) {
      commas += 1;
    } else if (byte === LIST || byte === OBJECT) {
      opened += 1;
    }

    if (commas >= most || opened > most) {
      return true;
    }
  }

  return false;
};
