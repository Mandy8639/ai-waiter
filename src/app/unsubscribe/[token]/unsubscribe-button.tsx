"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import type { UnsubscribeState } from "@/lib/guests/unsubscribe-actions";

export function UnsubscribeButton({
  action,
  restaurantName,
}: {
  action: (prev: UnsubscribeState) => Promise<UnsubscribeState>;
  restaurantName: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  if (state.done) {
    return (
      <p role="status" className="text-sm">
        Done. {state.restaurantName ?? restaurantName} won&apos;t email you
        again. If you tick the email box at the table on a later visit,
        that&apos;s you saying yes again.
      </p>
    );
  }
  return (
    <form action={formAction} className="flex flex-col items-center gap-3">
      {state.error && (
        <p role="alert" className="text-destructive text-sm">
          {state.error}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Unsubscribing…" : "Unsubscribe"}
      </Button>
    </form>
  );
}
