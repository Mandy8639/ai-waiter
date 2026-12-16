import { Skeleton } from "@/components/ui/skeleton";

/**
 * The kitchen board's own loading shape — header row, then the status
 * columns with order cards inside — instead of the dashboard's generic
 * page skeleton. The board is the app's front door (the staff app opens
 * straight here), so what a cook sees while it loads should already look
 * like the board: same columns, same card rhythm, nothing that jumps
 * when the real orders land.
 */
export default function KitchenLoading() {
  return (
    <div
      className="flex flex-1 flex-col gap-4"
      role="status"
      aria-label="Loading the kitchen board"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Skeleton className="size-8 rounded-full" />
          <Skeleton className="h-6 w-24" />
          <Skeleton className="h-5 w-14 rounded-full" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-24" />
          <Skeleton className="h-8 w-28" />
        </div>
      </div>

      <div className="-mx-4 flex flex-1 scroll-px-4 gap-3 overflow-hidden px-4 pb-2 sm:mx-0 sm:px-0">
        {[2, 3, 1].map((cards, column) => (
          <div
            key={column}
            className="bg-muted/50 flex w-[85vw] max-w-80 shrink-0 flex-col gap-3 rounded-xl border p-3 sm:w-80"
          >
            <div className="flex items-center justify-between gap-2 px-1">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-5 w-7 rounded-full" />
            </div>
            {Array.from({ length: cards }).map((_, card) => (
              <div
                key={card}
                className="bg-card flex flex-col gap-3 rounded-lg border p-4 shadow-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-5 w-12 rounded-full" />
                </div>
                <div className="flex flex-col gap-2">
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-4 w-5/6" />
                </div>
                <Skeleton className="h-11 w-full" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
