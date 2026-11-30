const CURRENCY_CODE = /^[A-Za-z]{3}$/;

export const moneyOf = (amount: number, currency: string): string => {
  const digits = amount < 0.1 ? 3 : 2;

  return CURRENCY_CODE.test(currency)
    ? new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: digits,
      }).format(amount)
    : `${amount.toFixed(digits)} ${currency}`;
};
