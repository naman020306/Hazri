interface Item {
  name?: string | number;
  value?: unknown;
  color?: string;
  dataKey?: unknown;
}

/** Theme-aware tooltip for Recharts (passed as `content={<ChartTooltip />}`). */
export function ChartTooltip({
  active,
  payload,
  label,
  unit = "%",
  labelPrefix = "",
}: {
  active?: boolean;
  payload?: readonly Item[];
  label?: string | number;
  unit?: string;
  labelPrefix?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-line bg-surface px-3 py-2 text-xs shadow-card">
      {label != null && label !== "" && (
        <p className="mb-1 font-semibold text-ink">
          {labelPrefix}
          {label}
        </p>
      )}
      {payload.map((p, i) => (
        <p key={i} className="flex items-center gap-2 text-muted">
          <span className="size-2 rounded-full" style={{ background: p.color }} />
          <span>{p.name}</span>
          <span className="ml-auto pl-3 font-semibold text-ink tabular">
            {typeof p.value === "number" ? p.value.toFixed(1).replace(/\.0$/, "") : String(p.value ?? "")}
            {unit}
          </span>
        </p>
      ))}
    </div>
  );
}

export const axisTick = { fill: "var(--muted)", fontSize: 12 };
