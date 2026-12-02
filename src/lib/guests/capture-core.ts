import { z } from "zod";

/**
 * Guest capture (Growth Suite A1): the pure half — phone normalisation,
 * the form schema, and the Guest Book's CSV. No `server-only` import,
 * following the codebase's extract-the-core convention
 * (src/lib/reports/csv.ts, src/lib/wifi/core.ts): validation is the part
 * that goes wrong, so it is testable without a database or a request.
 *
 * The database re-checks the phone shape and the birthday range
 * (20261203090000's CHECK constraints); this layer exists so a diner gets
 * a sentence about what to fix instead of a database exception.
 */

/**
 * A phone number as E.164: a leading +, then 7–15 digits.
 *
 * Diners type the number they know: spaces, dashes and brackets are
 * punctuation, not data, so they are stripped. A number with no country
 * code is read as a US number (+1) — the restaurants this ships to are
 * US restaurants, and a guest whose number is from elsewhere will type
 * their +code, which is always honoured as written. Anything that cannot
 * be read this way returns null rather than a guess: a wrong stored
 * number is worse than asking again, because the whole point of the
 * number is reaching this guest later.
 */
export function normalizePhoneToE164(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;

  if (hasPlus) {
    return digits.length >= 7 && digits.length <= 15 ? `+${digits}` : null;
  }
  // US national format: 10 digits, or 11 with the leading 1.
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return null;
}

const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** 'MM-DD' from a month/day pair, or null when the date cannot exist. Feb 29 is allowed: the year is never collected, and a leap-day birthday is real. */
export function formatBirthdayMd(month: number, day: number): string | null {
  if (!Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > MONTH_DAYS[month - 1]) return null;
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${mm}-${dd}`;
}

export const guestCaptureSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter your name.")
    .max(100, "Keep your name under 100 characters."),
  phone: z
    .string()
    .trim()
    .min(1, "Enter a phone number.")
    .transform((value, ctx) => {
      const normalized = normalizePhoneToE164(value);
      if (!normalized) {
        ctx.addIssue({
          code: "custom",
          message:
            "That phone number doesn't look complete — include the area code.",
        });
        return z.NEVER;
      }
      return normalized;
    }),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Enter a valid email.")
    .optional()
    .or(z.literal("")),
  birthdayMonth: z.coerce
    .number()
    .int("Choose a month.")
    .min(1, "Choose a month.")
    .max(12, "Choose a month.")
    .optional(),
  birthdayDay: z.coerce
    .number()
    .int("Choose a day.")
    .min(1, "Choose a day.")
    .max(31, "Choose a day.")
    .optional(),
  // Consent is never assumed: the checkboxes start unticked in the UI
  // and anything that is not an explicit true stays false here.
  smsConsent: z.boolean().default(false),
  emailConsent: z.boolean().default(false),
});

export interface GuestCaptureValue {
  name: string;
  phoneE164: string;
  email: string | null;
  birthdayMd: string | null;
  smsConsent: boolean;
  emailConsent: boolean;
}

export type ParseGuestCaptureResult =
  | { ok: true; value: GuestCaptureValue }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

/**
 * Raw form-shaped input in, one validated capture out. Birthday is two
 * optional fields on the form but one fact: half a birthday is refused
 * rather than stored as nothing, because a guest who typed a month
 * expects it to count.
 */
export function parseGuestCapture(input: {
  name: unknown;
  phone: unknown;
  email: unknown;
  birthdayMonth: unknown;
  birthdayDay: unknown;
  smsConsent: unknown;
  emailConsent: unknown;
}): ParseGuestCaptureResult {
  const parsed = guestCaptureSchema.safeParse({
    name: input.name,
    phone: input.phone,
    email: input.email === "" ? "" : input.email,
    birthdayMonth: input.birthdayMonth ?? undefined,
    birthdayDay: input.birthdayDay ?? undefined,
    smsConsent: input.smsConsent === true,
    emailConsent: input.emailConsent === true,
  });
  if (!parsed.success) {
    const flat = z.flattenError(parsed.error);
    const first =
      Object.values(flat.fieldErrors).flat()[0] ??
      flat.formErrors[0] ??
      "Check the details and try again.";
    return {
      ok: false,
      error: first,
      fieldErrors: flat.fieldErrors as Record<string, string[]>,
    };
  }

  const { birthdayMonth, birthdayDay } = parsed.data;
  let birthdayMd: string | null = null;
  if (birthdayMonth !== undefined || birthdayDay !== undefined) {
    birthdayMd =
      birthdayMonth !== undefined && birthdayDay !== undefined
        ? formatBirthdayMd(birthdayMonth, birthdayDay)
        : null;
    if (!birthdayMd) {
      return { ok: false, error: "That birthday date doesn't exist." };
    }
  }

  return {
    ok: true,
    value: {
      name: parsed.data.name,
      phoneE164: parsed.data.phone,
      email: parsed.data.email ? parsed.data.email : null,
      birthdayMd,
      smsConsent: parsed.data.smsConsent,
      emailConsent: parsed.data.emailConsent,
    },
  };
}

/** One row of the Guest Book, as the dashboard list and the CSV share it. */
export interface GuestBookRow {
  name: string;
  phoneE164: string;
  email: string | null;
  birthdayMd: string | null;
  visitCount: number;
  points: number;
  lastVisitAt: string;
  firstSeenAt: string;
}

/** 'MM-DD' as a diner would read it: "Mar 14". */
export function birthdayLabel(birthdayMd: string | null): string | null {
  if (!birthdayMd) return null;
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const month = Number(birthdayMd.slice(0, 2));
  const day = Number(birthdayMd.slice(3, 5));
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${months[month - 1]} ${day}`;
}
