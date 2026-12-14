import { z } from "zod";

/**
 * Founding Table lead capture: the pure half — the ordering options the
 * form offers and the schema the API route enforces. No `server-only`
 * import, following the codebase's extract-the-core convention
 * (src/lib/guests/capture-core.ts): the form imports ORDERING_OPTIONS
 * from here so the select and the server can never disagree about what
 * a valid answer is, and validation is testable without a database or
 * a request.
 *
 * The database re-checks the lengths, the email shape and the ordering
 * set (20261213090000's CHECK constraints); this layer exists so an
 * applicant gets a sentence about what to fix instead of a database
 * exception.
 */

/** Exactly the select's options, and exactly the migration's CHECK set. */
export const ORDERING_OPTIONS = [
  "Servers take every order",
  "At the counter",
  "Another QR menu",
  "By phone",
  "A mix of these",
] as const;

export type OrderingOption = (typeof ORDERING_OPTIONS)[number];

/**
 * The honeypot's field name. A real applicant never sees the input (the
 * form renders it off-screen, out of the tab order and hidden from
 * assistive tech), so anything in it came from a script filling every
 * field it found. Named like a field a bot would want to fill.
 */
export const HONEYPOT_FIELD = "website";

// No control characters anywhere: these values end up in an email
// subject and body (founding-table-notify.ts), and a newline in the
// restaurant name is how header injection starts. The form's inputs
// are single-line, so a real applicant cannot produce one.
const NO_CONTROL_CHARACTERS = /^[^\u0000-\u001f\u007f]+$/;

function textField(label: string, max: number) {
  return z
    .string({ error: `${label} is required.` })
    .trim()
    .min(1, `${label} is required.`)
    .max(max, `Keep ${label.toLowerCase()} under ${max} characters.`)
    .regex(
      NO_CONTROL_CHARACTERS,
      `${label} contains characters we can't save.`,
    );
}

export const foundingTableApplicationSchema = z.strictObject({
  restaurant: textField("Restaurant name", 120),
  name: textField("Your name", 100),
  // Stored as typed, within reason: a lead's phone may carry an
  // extension or a country code the guest-capture normaliser would
  // refuse, and the person working the lead reads it as written. The
  // digit count is the real check — punctuation is not data.
  phone: textField("Phone", 32).refine(
    (value) => {
      const digits = value.replace(/\D/g, "").length;
      return digits >= 7 && digits <= 15;
    },
    {
      error: "That phone number doesn't look complete — include the area code.",
    },
  ),
  email: z
    .string({ error: "Email is required." })
    .trim()
    .toLowerCase()
    .max(254, "Keep email under 254 characters.")
    .email("Enter a valid email."),
  location: textField("Location", 120),
  ordering: z.enum(ORDERING_OPTIONS, {
    error: "Choose how guests order today.",
  }),
  // Optional so an older cached form without the field still submits;
  // when present it must be empty to count as human (checked by
  // parseFoundingTableApplication, not here, so the route can answer a
  // tripped honeypot with a quiet success instead of an error a bot
  // could learn from).
  [HONEYPOT_FIELD]: z.string().max(200).optional(),
});

export interface FoundingTableApplication {
  restaurant: string;
  name: string;
  phone: string;
  email: string;
  location: string;
  ordering: OrderingOption;
}

export type ParseFoundingTableApplicationResult =
  | { ok: true; value: FoundingTableApplication; honeypotTripped: boolean }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

/**
 * Raw JSON-shaped input in, one validated application out. Unknown keys
 * are refused (strictObject): this endpoint takes exactly the form's
 * fields, and silently ignoring extras is how a renamed field becomes
 * a lead with a hole in it.
 */
export function parseFoundingTableApplication(
  input: unknown,
): ParseFoundingTableApplicationResult {
  const parsed = foundingTableApplicationSchema.safeParse(input);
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

  const { [HONEYPOT_FIELD]: honeypot, ...value } = parsed.data;
  return {
    ok: true,
    value,
    honeypotTripped: (honeypot ?? "").trim() !== "",
  };
}
