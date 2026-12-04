const SERVER_ERROR = 500;

const SERVICE_UNAVAILABLE = 503;

export const mayHaveActed = (status: number | null): boolean =>
  status === null || (status >= SERVER_ERROR && status !== SERVICE_UNAVAILABLE);
