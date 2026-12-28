/**
 * What one JSON that comes from outside may take. All of up to 64 MB fits, which is what Spotlight accepts, unless it
 * holds numbers such as 1e20, which JavaScript writes out.
 */
export const MOST_RECEIVED_BYTES = 128 * 1024 * 1024;
