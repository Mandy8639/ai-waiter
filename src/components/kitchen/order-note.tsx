import { TriangleAlert } from "lucide-react";
import { isAllergyNote } from "@/lib/orders/is-allergy-note";

/**
 * The order's note on the kitchen board. An allergy looks nothing like
 * "extra napkins please": bordered, larger, with an icon and the word
 * itself, so it doesn't depend on colour alone.
 */
export function OrderNote({ note }: { note: string }) {
  if (isAllergyNote(note)) {
    return (
      <p className="border-destructive bg-destructive/10 text-foreground flex gap-2 rounded-md border-2 p-3 text-base font-semibold whitespace-pre-line">
        <TriangleAlert
          className="text-destructive mt-0.5 size-5 shrink-0"
          aria-hidden="true"
        />
        <span className="min-w-0 break-words">{note}</span>
      </p>
    );
  }
  return (
    <p className="bg-muted rounded-md p-2.5 text-sm whitespace-pre-line">
      <span className="font-medium">Note: </span>
      {note}
    </p>
  );
}
