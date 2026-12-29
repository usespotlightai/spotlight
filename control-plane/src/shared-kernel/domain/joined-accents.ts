/** The text with each letter and its accent as one character, where there is one for both (Unicode NFC). Two texts that are the same this way are the same text; stored fingerprints and hashes keep the form a text has. */
export const joinedAccents = (text: string): string => text.normalize('NFC');
