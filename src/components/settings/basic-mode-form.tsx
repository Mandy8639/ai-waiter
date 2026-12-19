"use client";

import { useActionState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import type { SettingsFormState } from "@/lib/settings/actions";

const initialState: SettingsFormState = {};

/**
 * Owner-only restaurant mode switch (Settings). Basic mode is the
 * counter-payments tier every restaurant starts in: QR menu, AI waiter
 * and kitchen, with the payments surfaces hidden. Turning it off enables
 * the full feature set. The write goes through the set_basic_mode RPC —
 * see updateBasicMode in lib/settings/actions.ts for why a direct update
 * cannot work.
 */
export function BasicModeForm({
  action,
  basicMode,
}: {
  action: (
    prevState: SettingsFormState,
    formData: FormData,
  ) => Promise<SettingsFormState>;
  basicMode: boolean;
}) {
  const [state, formAction, isPending] = useActionState(action, initialState);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {state.error && (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      {state.success && (
        <Alert>
          <AlertDescription>Saved.</AlertDescription>
        </Alert>
      )}

      <div className="flex items-start gap-2">
        <Checkbox
          id="basicMode"
          name="basicMode"
          defaultChecked={basicMode}
          disabled={isPending}
        />
        <Label htmlFor="basicMode" className="flex flex-col gap-0.5">
          <span>Basic mode — guests pay at the counter</span>
          <span className="text-muted-foreground text-xs font-normal">
            Basic mode shows the QR menu, AI waiter and kitchen only: no online
            payments, POS, Settle up or takings reports. Untick it to turn on
            the full Tableside feature set, including card and UPI payments.
            Only the owner can change this.
          </span>
        </Label>
      </div>

      <Button
        type="submit"
        disabled={isPending}
        className="self-start"
        variant="outline"
      >
        {isPending ? "Saving…" : "Save mode"}
      </Button>
    </form>
  );
}
