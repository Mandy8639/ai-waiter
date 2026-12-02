"use client";

import { useActionState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/dashboard/form-field";
import type { SettingsFormState } from "@/lib/settings/actions";

const initialState: SettingsFormState = {};

/**
 * Kitchen-delay alerts (20261207090000): how long after an order should
 * have started before the kitchen's devices buzz, the overview says so,
 * and its card on the kitchen board says "Late". 0 turns it off.
 */
export function KitchenDelayForm({
  action,
  defaultValue,
  disabled,
}: {
  action: (
    prevState: SettingsFormState,
    formData: FormData,
  ) => Promise<SettingsFormState>;
  defaultValue: number;
  disabled?: boolean;
}) {
  const [state, formAction, isPending] = useActionState(action, initialState);
  const readOnly = disabled || isPending;

  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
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
      <FormField
        id="kitchenDelayMinutes"
        label="An order is late after (minutes)"
        errors={state.fieldErrors?.kitchenDelayMinutes}
        hint="Counted from when the order was placed — or, for a pickup order, from when the kitchen should start it. 5 to 180; 0 turns these alerts off."
      >
        <Input
          id="kitchenDelayMinutes"
          name="kitchenDelayMinutes"
          type="number"
          min={0}
          max={180}
          step={1}
          disabled={readOnly}
          defaultValue={defaultValue}
        />
      </FormField>
      {!disabled && (
        <Button type="submit" disabled={isPending} className="self-start">
          {isPending ? "Saving…" : "Save"}
        </Button>
      )}
    </form>
  );
}
