// Abramowitz and Stegun 7.1.26: the standard normal distribution function, to within 1.5e-7.
const normalCdf = (z: number): number => {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const tail =
    t *
    (0.254829592 +
      t *
        (-0.284496736 +
          t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) *
    Math.exp(-x * x);

  return z >= 0 ? 1 - tail / 2 : tail / 2;
};

// The z a standard normal stays under with probability p, by bisection.
export const normalQuantile = (p: number): number => {
  let low = -10;
  let high = 10;

  for (let step = 0; step < 60; step += 1) {
    const middle = (low + high) / 2;

    if (normalCdf(middle) < p) {
      low = middle;
    } else {
      high = middle;
    }
  }

  return (low + high) / 2;
};
