import type { ConditionCheck } from "@leadgen/core/booking/condition";
import { PHOTO_PRICING } from "@leadgen/core/booking/photo-pricing";
import { cn } from "@/lib/utils";

// How the car's condition was worked out from the customer's photos, and
// whether the price still needs confirming once the owner has seen the car.
// Shared by the bookings list, the booking and lead pages and the diary. With
// photo pricing off, only the levels already worked out are still shown.
export function ConditionNote({
  condition,
  needsInspection,
  size = "sm",
}: {
  condition: ConditionCheck | null;
  needsInspection: boolean;
  size?: "xs" | "sm";
}) {
  if (!condition && !needsInspection) return null;

  const confirm = "Price to be confirmed after seeing the car.";
  const reason = !PHOTO_PRICING
    ? null
    : condition?.result === "unsure"
      ? "The photos didn't show enough to judge the condition."
      : condition?.result === "failed"
        ? "The photo check didn't run, so the condition wasn't priced."
        : condition?.result === "not_checked"
          ? "No photos, so the condition wasn't priced."
          : null;
  if (!PHOTO_PRICING && condition?.result !== "assessed" && !needsInspection) return null;
  const level = condition?.result === "assessed" && condition.label ? condition.label.split(":")[0] : null;

  return (
    <div className={cn("grid gap-1", size === "xs" && "text-xs")}>
      {level && (
        <p>
          <span className="text-muted-foreground">Condition from photos:</span> <span className="font-medium">{level}</span>
          {condition?.confidence !== null && condition?.confidence !== undefined && (
            <span className="text-muted-foreground"> ({Math.round(condition.confidence * 100)}% sure)</span>
          )}
        </p>
      )}
      {condition?.summary && <p className="text-muted-foreground">&ldquo;{condition.summary}&rdquo;</p>}
      {needsInspection && (
        <p className={cn("rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-100", size === "xs" ? "px-2 py-1" : "px-3 py-2")}>
          {reason ? `${reason} ${confirm}` : confirm}
        </p>
      )}
    </div>
  );
}
