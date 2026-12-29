import { useState } from "react";
import { PERIODS, readPeriod, writePeriod, type PeriodName } from "@/lib/thoughts/graph-state";

/** Days for Recent and Forgotten, chosen by the person and remembered on this device. */
export function usePeriod(name: PeriodName) {
  const [days, setDays] = useState(() => readPeriod(name));
  return [
    days,
    (d: number) => {
      writePeriod(name, d);
      setDays(d);
    },
  ] as const;
}

export function PeriodSelect({
  name,
  value,
  onChange,
}: {
  name: PeriodName;
  value: number;
  onChange: (days: number) => void;
}) {
  return (
    <select
      aria-label="Period"
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="border border-border bg-card px-1 py-0.5 text-xs"
    >
      {PERIODS.map((d) => (
        <option key={d} value={d}>
          {name === "recent" ? `Last ${d} days` : `Not opened for ${d} days`}
        </option>
      ))}
    </select>
  );
}
