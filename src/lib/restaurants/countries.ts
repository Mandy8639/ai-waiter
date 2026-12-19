/**
 * The countries a restaurant can pick at onboarding and in Settings.
 *
 * `restaurants.country` decides which payment providers and tax handling a
 * restaurant gets (Razorpay + the GST fields are India-only today), so the
 * value is an ISO 3166-1 alpha-2 code, never free text. The list is the
 * markets Tableside plausibly serves, US and India first; adding a country
 * is a one-line change here — the database stores any two-letter code the
 * schema lets through.
 */
export interface Country {
  code: string;
  name: string;
}

export const COUNTRIES: Country[] = [
  { code: "US", name: "United States" },
  { code: "IN", name: "India" },
  { code: "GB", name: "United Kingdom" },
  { code: "CA", name: "Canada" },
  { code: "AU", name: "Australia" },
  { code: "NZ", name: "New Zealand" },
  { code: "IE", name: "Ireland" },
  { code: "AE", name: "United Arab Emirates" },
  { code: "SG", name: "Singapore" },
  { code: "DE", name: "Germany" },
  { code: "FR", name: "France" },
  { code: "ES", name: "Spain" },
  { code: "IT", name: "Italy" },
  { code: "NL", name: "Netherlands" },
  { code: "SE", name: "Sweden" },
  { code: "CH", name: "Switzerland" },
  { code: "JP", name: "Japan" },
  { code: "KR", name: "South Korea" },
  { code: "BR", name: "Brazil" },
  { code: "MX", name: "Mexico" },
  { code: "ZA", name: "South Africa" },
  { code: "NG", name: "Nigeria" },
  { code: "KE", name: "Kenya" },
  { code: "PK", name: "Pakistan" },
  { code: "BD", name: "Bangladesh" },
  { code: "LK", name: "Sri Lanka" },
];

export const COUNTRY_CODES: ReadonlySet<string> = new Set(
  COUNTRIES.map((c) => c.code),
);

/** The stored value when a restaurant predates the country field. */
export const DEFAULT_COUNTRY = "US";
