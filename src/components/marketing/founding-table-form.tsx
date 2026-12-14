"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SUPPORT_CONTACT_EMAIL } from "@/lib/legal/support";
import {
  HONEYPOT_FIELD,
  ORDERING_OPTIONS,
} from "@/lib/marketing/founding-table-core";

/**
 * Founding Table application form.
 *
 * Submitting posts to /api/founding-table, which saves the application
 * (founding_table_applications, 20261213090000) and notifies the
 * support inbox. This used to be a mailto: stub — the visitor's own
 * email app opened with the application pre-addressed, and a lead
 * whose owner never pressed send in that draft vanished. The mailto
 * survives only as the failure fallback below, so no lead is ever
 * lost to a broken endpoint: if the POST fails for any reason, the
 * applicant is offered the same pre-addressed email instead.
 */
const selectClassName =
  "border-input focus-visible:border-ring focus-visible:ring-ring/50 h-8 w-full min-w-0 rounded-lg border bg-transparent px-2.5 py-1 text-base transition-colors outline-none focus-visible:ring-3 md:text-sm";

type FormState =
  | { status: "idle" }
  | { status: "submitting" }
  | { status: "success" }
  | { status: "error"; message: string; mailtoHref: string };

export function FoundingTableForm() {
  const [state, setState] = useState<FormState>({ status: "idle" });

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const get = (name: string) => String(data.get(name) ?? "").trim();
    const application = {
      restaurant: get("restaurant"),
      name: get("name"),
      phone: get("phone"),
      email: get("email"),
      location: get("location"),
      ordering: get("ordering"),
      [HONEYPOT_FIELD]: get(HONEYPOT_FIELD),
    };
    // The old hand-off, kept ready before anything can fail: if the
    // POST doesn't land, this link carries the same application into
    // the visitor's email app, addressed to the support inbox.
    const lines = [
      `Restaurant: ${application.restaurant}`,
      `Name: ${application.name}`,
      `Phone: ${application.phone}`,
      `Email: ${application.email}`,
      `Location: ${application.location}`,
      `How guests order today: ${application.ordering}`,
    ];
    const mailtoHref = `mailto:${SUPPORT_CONTACT_EMAIL}?subject=${encodeURIComponent(
      `Founding Table application — ${application.restaurant}`,
    )}&body=${encodeURIComponent(lines.join("\n"))}`;

    setState({ status: "submitting" });
    try {
      const response = await fetch("/api/founding-table", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(application),
      });
      const result = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!response.ok || !result?.ok) {
        setState({
          status: "error",
          message:
            result?.error ??
            "We couldn't save your application just now. Please try again.",
          mailtoHref,
        });
        return;
      }
      setState({ status: "success" });
    } catch {
      setState({
        status: "error",
        message:
          "We couldn't save your application just now. Please try again.",
        mailtoHref,
      });
    }
  }

  if (state.status === "success") {
    return (
      <div role="status" className="flex flex-col gap-3">
        <p className="text-base font-medium">
          Thanks — your application is in.
        </p>
        <p className="text-muted-foreground text-sm">
          We reply within 2 working days. Applying doesn&apos;t commit you to
          anything.
        </p>
      </div>
    );
  }

  const submitting = state.status === "submitting";

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="ft-restaurant">Restaurant name</Label>
          <Input
            id="ft-restaurant"
            name="restaurant"
            required
            maxLength={120}
            autoComplete="organization"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="ft-name">Your name</Label>
          <Input
            id="ft-name"
            name="name"
            required
            maxLength={100}
            autoComplete="name"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="ft-phone">Phone</Label>
          <Input
            id="ft-phone"
            name="phone"
            type="tel"
            required
            maxLength={32}
            autoComplete="tel"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="ft-email">Email</Label>
          <Input
            id="ft-email"
            name="email"
            type="email"
            required
            maxLength={254}
            autoComplete="email"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="ft-location">Where is your restaurant?</Label>
          <Input
            id="ft-location"
            name="location"
            placeholder="City / neighbourhood"
            required
            maxLength={120}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="ft-ordering">How do guests order today?</Label>
          <select
            id="ft-ordering"
            name="ordering"
            className={selectClassName}
            defaultValue={ORDERING_OPTIONS[0]}
          >
            {ORDERING_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
      </div>
      {/* Honeypot: off-screen, out of the tab order, hidden from
          assistive tech. A person never fills it; a script filling
          every field does, and the API quietly stores nothing. */}
      <div aria-hidden="true" className="sr-only">
        <Label htmlFor="ft-website">Website</Label>
        <Input
          id="ft-website"
          name={HONEYPOT_FIELD}
          tabIndex={-1}
          autoComplete="off"
        />
      </div>
      <div className="flex flex-col gap-3">
        <Button
          type="submit"
          size="lg"
          className="self-start"
          disabled={submitting}
        >
          {submitting
            ? "Sending your application…"
            : "Apply for the Founding Table"}
        </Button>
        <p className="text-muted-foreground text-sm">
          We reply within 2 working days. Applying doesn&apos;t commit you to
          anything.
        </p>
        {state.status === "error" ? (
          <p role="alert" className="text-sm font-medium">
            {state.message}{" "}
            <a href={state.mailtoHref} className="underline underline-offset-4">
              Send it by email instead
            </a>{" "}
            and we&apos;ll take it from there.
          </p>
        ) : null}
      </div>
    </form>
  );
}
