"use client";

import { useState, useTransition } from "react";
import { Switch } from "@/components/ui/switch";
import type { AutomationToggleState } from "@/lib/guests/capture-actions";

/**
 * One automation's on/off switch on the Automations hub. Deliberately
 * not an optimistic flip: the new value goes to the server first and
 * the switch only stays where the server put it (the page revalidates),
 * because for guest capture the setting is enforced inside
 * capture_guest() — showing "on" while the database says "off" would
 * be a lie with a guest's phone number behind it.
 */
export function AutomationToggle({
  action,
  enabled,
  label,
  disabled = false,
}: {
  action: (
    prev: AutomationToggleState,
    formData: FormData,
  ) => Promise<AutomationToggleState>;
  enabled: boolean;
  label: string;
  /** Can't be switched on yet (needs setup). Turning off is always allowed. */
  disabled?: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [isPending, start] = useTransition();

  function toggle(next: boolean) {
    setError(null);
    start(async () => {
      const formData = new FormData();
      formData.set("enabled", String(next));
      const result = await action({}, formData);
      if (result.error) setError(result.error);
    });
  }

  return (
    <span className="flex items-center gap-2">
      <Switch
        checked={enabled}
        onCheckedChange={toggle}
        disabled={isPending || (disabled && !enabled)}
        aria-label={`${label}: ${enabled ? "on" : "off"}`}
      />
      <span className="type-caption text-muted-foreground">
        {isPending ? "Saving…" : enabled ? "On" : "Off"}
      </span>
      {error && (
        <span role="alert" className="text-destructive text-sm">
          {error}
        </span>
      )}
    </span>
  );
}
