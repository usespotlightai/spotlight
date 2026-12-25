// Raise this when a query keeps its answer in another form than before.
const QUERY_RESULT_SHAPE_VERSION = 2;

export const dataShapeOf = (apiShape: string): string =>
  `${QUERY_RESULT_SHAPE_VERSION}-${apiShape}`;
