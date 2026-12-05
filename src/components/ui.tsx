import { useId, useRef, type ReactNode } from "react";
import { LayoutGroup, motion, useInView, type HTMLMotionProps } from "motion/react";
import type { LucideIcon } from "lucide-react";
import { STANDING_META, type Standing } from "../lib/attendance";
import { EASE_OUT, SplitText, itemVariants } from "./motion";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/** Surface card. Rises into place when inside a RevealGroup. */
export function Card({ className, children, ...rest }: HTMLMotionProps<"div">) {
  return (
    <motion.div variants={itemVariants} className={cx("rounded-2xl border border-line bg-surface shadow-card", className)} {...rest}>
      {children}
    </motion.div>
  );
}

export function CardHeader({
  title,
  subtitle,
  action,
  icon: Icon,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5">
      <div className="flex min-w-0 items-start gap-3">
        {Icon && (
          <motion.span
            className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary"
            whileHover={{ rotate: -8, scale: 1.08 }}
            transition={{ type: "spring", stiffness: 400, damping: 15 }}
          >
            <Icon size={16} />
          </motion.span>
        )}
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold text-ink">{title}</h3>
          {subtitle && <p className="mt-0.5 text-[13px] text-muted">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}

export function PageHeader({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-[28px]">
          <SplitText key={title} text={title} />
        </h1>
        {description && (
          <motion.p
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.04, duration: 0.24, ease: EASE_OUT }}
            className="mt-1 max-w-2xl text-sm text-muted"
          >
            {description}
          </motion.p>
        )}
      </div>
      {children && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.06, duration: 0.24, ease: EASE_OUT }}>
          {children}
        </motion.div>
      )}
    </div>
  );
}

export function StatTile({
  icon: Icon,
  label,
  value,
  sub,
  tone = "primary",
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: "primary" | "emerald" | "amber" | "rose" | "sky";
}) {
  const tones = {
    primary: "bg-primary-soft text-primary",
    emerald: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    amber: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
    rose: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
    sky: "bg-sky-500/10 text-sky-600 dark:text-sky-400",
  } as const;
  return (
    <Card className="group p-4" whileHover={{ y: -3 }} transition={{ type: "spring", stiffness: 400, damping: 25 }}>
      <div className="flex items-start justify-between gap-2">
        <p className="pt-1 text-[12.5px] leading-tight font-semibold text-muted">{label}</p>
        <span className={cx("grid size-8 shrink-0 place-items-center rounded-lg transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-6", tones[tone])}>
          <Icon size={16} />
        </span>
      </div>
      <p className="tabular mt-1.5 text-2xl font-extrabold tracking-tight text-ink">{value}</p>
      {sub && <div className="mt-1 text-[12px] leading-snug text-muted">{sub}</div>}
    </Card>
  );
}

/** Circular progress ring that draws itself in when it scrolls into view. */
export function Ring({
  value,
  size = 120,
  stroke = 10,
  color = "var(--primary)",
  marker,
  children,
}: {
  value: number;
  size?: number;
  stroke?: number;
  color?: string;
  /** optional tick (0–100) drawn on the track, e.g. the 75% line */
  marker?: number;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, margin: "0px 0px -30px 0px" });
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value));
  const markerAngle = marker != null ? (marker / 100) * 2 * Math.PI - Math.PI / 2 : 0;
  const glow = color.startsWith("#") ? `drop-shadow(0 0 ${Math.max(3, stroke / 2)}px ${color}55)` : undefined;
  return (
    <div ref={ref} className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90 overflow-visible" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--ring-track)" strokeWidth={stroke} />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: inView ? c * (1 - v / 100) : c }}
          transition={{ duration: 0.3, ease: EASE_OUT }}
          style={{ transition: "stroke 0.4s", filter: glow }}
        />
      </svg>
      {marker != null && (
        <motion.span
          initial={{ opacity: 0 }}
          animate={{ opacity: inView ? 1 : 0 }}
          transition={{ delay: 0.1 }}
          className="absolute h-[3px] rounded-full bg-ink/60"
          style={{
            width: stroke + 6,
            left: size / 2 + Math.cos(markerAngle) * r - (stroke + 6) / 2,
            top: size / 2 + Math.sin(markerAngle) * r - 1.5,
            rotate: (markerAngle * 180) / Math.PI,
          }}
          title={`${marker}% target`}
        />
      )}
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  );
}

export function StandingBadge({ standing, className }: { standing: Standing; className?: string }) {
  const m = STANDING_META[standing];
  return (
    <motion.span
      key={standing}
      initial={{ scale: 0.6, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: "spring", stiffness: 500, damping: 22 }}
      className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold", m.bg, m.text, className)}
    >
      <span className="relative flex size-1.5">
        {standing === "short" && <span className="absolute inline-flex size-full animate-ping rounded-full opacity-75" style={{ background: m.hex }} />}
        <span className="relative inline-flex size-1.5 rounded-full" style={{ background: m.hex }} />
      </span>
      {m.label}
    </motion.span>
  );
}

/** Horizontal bar with a target marker line (e.g. 75%) that fills in when visible. */
export function MarginBar({ value, target, color }: { value: number; target: number; color: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, margin: "0px 0px -20px 0px" });
  return (
    <div ref={ref} className="relative h-2 w-full rounded-full bg-[var(--ring-track)]">
      <motion.div
        className="h-full rounded-full"
        style={{ background: color }}
        initial={{ width: "0%" }}
        animate={{ width: inView ? `${Math.min(100, Math.max(0, value))}%` : "0%" }}
        transition={{ duration: 0.3, ease: EASE_OUT, delay: 0.03 }}
      />
      <div className="absolute -top-1 h-4 w-0.5 rounded-full bg-ink/70" style={{ left: `${target}%` }} title={`${target}% target`} />
    </div>
  );
}

/** Segmented control with a spring pill that slides to the active option. */
export function Segmented<T extends string | number>({
  value,
  onChange,
  options,
  size = "md",
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode }[];
  size?: "sm" | "md";
}) {
  const id = useId();
  return (
    <LayoutGroup id={id}>
      <motion.div layoutScroll className="inline-flex max-w-full overflow-x-auto rounded-xl border border-line bg-surface-2 p-1">
        {options.map((o) => {
          const active = value === o.value;
          return (
            <button
              key={String(o.value)}
              type="button"
              onClick={() => onChange(o.value)}
              aria-pressed={active}
              className={cx(
                "relative shrink-0 rounded-lg font-semibold whitespace-nowrap transition-colors",
                size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-[13px]",
                active ? "text-ink" : "text-muted hover:text-ink",
              )}
            >
              {active && (
                <motion.span
                  layoutId="segmented-pill"
                  className="absolute inset-0 rounded-lg bg-surface shadow-sm ring-1 ring-black/5 dark:ring-white/10"
                  transition={{ type: "spring", stiffness: 520, damping: 38 }}
                />
              )}
              <span className="relative">{o.label}</span>
            </button>
          );
        })}
      </motion.div>
    </LayoutGroup>
  );
}

export function Avatar({ initials, color, size = 36 }: { initials: string; color: string; size?: number }) {
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full font-bold text-white"
      style={{ width: size, height: size, background: color, fontSize: size * 0.36 }}
    >
      {initials}
    </span>
  );
}

export function SubjectChip({ name, color }: { name: string; color: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold" style={{ background: `${color}1f`, color }}>
      <span className="size-1.5 rounded-full" style={{ background: color }} />
      {name}
    </span>
  );
}

export interface SliderTick {
  at: number;
  label: string;
  color?: string;
}

/** Range slider; optional labelled ticks (e.g. grade boundaries) above the track. */
export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  label,
  ticks,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  label: string;
  ticks?: SliderTick[];
}) {
  const pos = (v: number) => (max === min ? 0 : ((v - min) / (max - min)) * 100);
  // the 20px thumb never reaches the very edges, so offset ticks to line up with its centre
  const left = (v: number) => `calc(${pos(v)}% + ${(0.5 - pos(v) / 100) * 20}px)`;
  return (
    <div className={cx("relative", ticks && ticks.length > 0 && "pt-5")}>
      {ticks?.map((t) => (
        <span key={t.label} className="pointer-events-none absolute top-0 -translate-x-1/2 text-[10px] leading-none font-extrabold" style={{ left: left(t.at), color: t.color }}>
          {t.label}
        </span>
      ))}
      {ticks?.map((t) => (
        <span
          key={`${t.label}-tick`}
          className="pointer-events-none absolute h-3.5 w-0.5 -translate-x-1/2 rounded-full"
          style={{ left: left(t.at), bottom: -4, background: t.color ?? "var(--muted)", opacity: 0.7 }}
        />
      ))}
      <input
        aria-label={label}
        type="range"
        className="slider relative"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ ["--fill" as string]: `${pos(value)}%` }}
      />
    </div>
  );
}
