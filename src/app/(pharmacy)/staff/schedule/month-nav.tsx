import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { getT } from "@/i18n/server";
import { shiftMonth } from "@/lib/commission";
import { MONTHS_AHEAD } from "@/lib/schedule";

/** Arrows to the month before and after, from this month to the last one that can be planned. */
export async function MonthNav({ path, month, thisMonth, label }: { path: string; month: string; thisMonth: string; label: string }) {
  const t = await getT();
  const step = (to: string, text: string, icon: React.ReactNode) =>
    to < thisMonth || to > shiftMonth(thisMonth, MONTHS_AHEAD) ? (
      <span className={buttonClass({ variant: "outline", size: "icon", className: "pointer-events-none size-10 opacity-45" })}>{icon}</span>
    ) : (
      <Link href={`${path}?month=${to}`} aria-label={text} className={buttonClass({ variant: "outline", size: "icon", className: "size-10" })}>
        {icon}
      </Link>
    );
  return (
    <div className="flex items-center gap-2">
      {step(shiftMonth(month, -1), t("schedule.previousMonth"), <ChevronLeft />)}
      <span className="min-w-32 text-center font-semibold" data-month={month}>
        {label}
      </span>
      {step(shiftMonth(month, 1), t("schedule.nextMonth"), <ChevronRight />)}
    </div>
  );
}
