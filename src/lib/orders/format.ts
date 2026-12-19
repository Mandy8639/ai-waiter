/** Orders carry their own currency (copied from the restaurant at submission time — see docs/database.md#orders-batch-5), so formatting always uses the order's value, never a hardcoded "USD". */

/**
 * The display locale for a currency, where the currency implies one.
 *
 * formatMoney used to pass `undefined` (the viewer's locale) for every
 * currency, so an Indian guest on an en-US browser — and every
 * server-rendered surface, where the "viewer" is the server — saw
 * ₹100,000.00 with Western grouping instead of ₹1,00,000.00. The
 * currency, not the viewer, decides: INR is written the Indian way
 * wherever it appears. Currencies without an entry keep the viewer's
 * locale, as before.
 */
const LOCALE_BY_CURRENCY: Record<string, string> = {
  INR: "en-IN",
};

export function localeForCurrency(currency: string): string | undefined {
  return LOCALE_BY_CURRENCY[currency.toUpperCase()];
}

export function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(localeForCurrency(currency), {
      style: "currency",
      currency,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

/** The currency's symbol alone ("$", "₹"), for labels like "Price (₹)". Falls back to the code itself when Intl doesn't know the currency. */
export function currencySymbol(currency: string): string {
  try {
    const parts = new Intl.NumberFormat(localeForCurrency(currency), {
      style: "currency",
      currency,
    }).formatToParts(0);
    return parts.find((part) => part.type === "currency")?.value ?? currency;
  } catch {
    return currency;
  }
}
