"use client";

import { useActionState, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/dashboard/form-field";
import type { TableFormState } from "@/lib/tables/actions";

const initialState: TableFormState = {};

/** "Tables 1 to 14", in one step. */
export function TableRangeForm({
  action,
  defaultFrom = 1,
}: {
  action: (
    prevState: TableFormState,
    formData: FormData,
  ) => Promise<TableFormState>;
  defaultFrom?: number;
}) {
  const [state, formAction, isPending] = useActionState(action, initialState);
  const errors = state.fieldErrors ?? {};
  // Controlled, so a refused range keeps what was typed.
  const [from, setFrom] = useState(String(defaultFrom));
  const [to, setTo] = useState("");

  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      {state.error && (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      <div className="grid grid-cols-2 gap-3">
        <FormField id="from" label="From table" errors={errors.from}>
          <Input
            id="from"
            name="from"
            inputMode="numeric"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            disabled={isPending}
            aria-invalid={!!errors.from}
          />
        </FormField>
        <FormField id="to" label="To table" errors={errors.to}>
          <Input
            id="to"
            name="to"
            inputMode="numeric"
            placeholder="e.g. 14"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            disabled={isPending}
            aria-invalid={!!errors.to}
          />
        </FormField>
      </div>
      <Button type="submit" size="lg" disabled={isPending}>
        {isPending ? "Creating…" : "Create tables"}
      </Button>
    </form>
  );
}
