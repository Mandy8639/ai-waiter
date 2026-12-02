"use client";

import { useActionState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/dashboard/native-select";
import { FormField } from "@/components/dashboard/form-field";
import type { ReservationFormState } from "@/lib/reservations/actions";

/**
 * Moving a booking (20261210090000). The same double-booking rule as
 * creating one; a pending request has no table yet, so only its time
 * moves.
 */
export function RescheduleForm({
  action,
  tables,
  currentTableId,
  currentTime,
  timeZone,
}: {
  action: (
    prev: ReservationFormState,
    formData: FormData,
  ) => Promise<ReservationFormState>;
  /** Omitted for a pending request. */
  tables?: { id: string; label: string }[];
  currentTableId?: string | null;
  /** "YYYY-MM-DDTHH:mm" in the restaurant's zone. */
  currentTime: string;
  timeZone: string;
}) {
  const [state, formAction, isPending] = useActionState(action, {});
  const errors = state.fieldErrors ?? {};
  return (
    <form action={formAction} className="flex flex-col gap-5" noValidate>
      {state.error && (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      {tables && (
        <FormField id="tableId" label="Table" errors={errors.tableId}>
          <NativeSelect
            id="tableId"
            name="tableId"
            defaultValue={currentTableId ?? ""}
            disabled={isPending}
          >
            {tables.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      )}
      <FormField
        id="reservationTime"
        label="New date & time"
        errors={errors.reservationTime}
        hint={`In the restaurant's time zone (${timeZone}). Refused if the table already has a booking within 90 minutes. The guest gets a fresh reminder for the new time.`}
      >
        <Input
          id="reservationTime"
          name="reservationTime"
          type="datetime-local"
          defaultValue={currentTime}
          required
          disabled={isPending}
        />
      </FormField>
      <Button type="submit" disabled={isPending} className="self-start">
        {isPending ? "Moving…" : "Move booking"}
      </Button>
    </form>
  );
}
